import { onRequest, type Request } from "firebase-functions/v2/https";
import { createHmac, timingSafeEqual } from "node:crypto";
import { z } from "zod";
import { db, rtdb, loadSettings } from "./config";
import { resolveAlert } from "./alerts";
import { logState } from "./commands";
import { tankStatusOf } from "./shared/guard";

/**
 * ESP32 → cloud interface (HTTPS). No Firebase credentials ever live on the device.
 *
 * Every request carries:
 *   x-device-id, x-timestamp (epoch ms, device clock synced via NTP),
 *   x-signature = hex(HMAC-SHA256(secret, `${deviceId}.${timestamp}.${METHOD}.${path}.${rawBody}`))
 * The secret is stored in Firestore `deviceSecrets/{deviceId}` (denied to all clients by rules).
 * Timestamps must be within ±2 min and strictly increasing per device (replay protection).
 * Server time is authoritative for stored readings.
 */
const SKEW_MS = 120_000;
const num = z.number().finite();

async function authenticate(req: Request): Promise<{ deviceId: string; stationId: string } | { code: number; error: string }> {
  const deviceId = req.get("x-device-id") ?? ""; const ts = Number(req.get("x-timestamp")); const sig = req.get("x-signature") ?? "";
  if (!/^[A-Za-z0-9_-]{3,40}$/.test(deviceId) || !Number.isFinite(ts)) return { code: 401, error: "bad credentials" };
  if (Math.abs(Date.now() - ts) > SKEW_MS) return { code: 401, error: "clock skew" };
  const [secretDoc, devDoc] = await Promise.all([db().doc(`deviceSecrets/${deviceId}`).get(), db().doc(`devices/${deviceId}`).get()]);
  if (!secretDoc.exists || secretDoc.get("revoked") || !devDoc.exists) return { code: 401, error: "unknown device" };
  const raw = req.rawBody?.toString("utf8") ?? "";
  const expected = createHmac("sha256", secretDoc.get("secret") as string).update(`${deviceId}.${ts}.${req.method}.${req.path}.${raw}`).digest();
  const given = Buffer.from(sig, "hex");
  if (given.length !== expected.length || !timingSafeEqual(given, expected)) return { code: 401, error: "bad signature" };
  const lastRef = rtdb().ref(`meta/lastTs/${deviceId}`);
  const last = (await lastRef.get()).val() as number | null;
  if (last && ts <= last) return { code: 409, error: "replayed or out-of-order request" };
  await lastRef.set(ts);
  return { deviceId, stationId: devDoc.get("stationId") as string };
}

const Reading = z.object({
  stationId: z.string().min(1).max(40),
  turbidity: num.min(0).max(4000),
  turbidityUnit: z.enum(["index", "NTU"]).default("index"),
  turbidityADC: num.min(0).max(4095).optional(),
  turbidityVoltage: num.min(0).max(10).optional(),
  turbidityCondition: z.enum(["NORMAL", "SUSPICIOUS", "HIGHLY CLOUDY"]).optional(),
});
const Status = z.object({ firmware: z.string().max(20), rssi: num, uptimeS: num, power: z.object({ source: z.enum(["mains", "battery", "solar"]), batteryPct: num.optional(), ok: z.boolean() }), sensors: z.array(z.object({ sensor: z.string().max(12), ok: z.boolean(), note: z.string().max(80).optional() })).max(12) });
const Valve = z.object({ gateId: z.string(), position: z.enum(["normal", "tank", "moving", "fault", "unknown"]), limitNormal: z.boolean(), limitTank: z.boolean(), emergency: z.boolean(), localInterlock: z.string().max(120).optional() });
const Tank = z.object({ levelCm: num.min(0).max(1000), floatFull: z.boolean(), sensorOk: z.boolean() });
const Ack = z.object({ commandId: z.string().max(40), state: z.enum(["executing", "confirmed", "failed"]), position: z.enum(["normal", "tank", "moving", "fault", "unknown"]).optional(), error: z.string().max(120).optional() });

export const device = onRequest({ cors: false }, async (req, res) => {
  const auth = await authenticate(req);
  if ("error" in auth) { res.status(auth.code).json({ ok: false, error: auth.error }); return; }
  const { deviceId, stationId } = auth; const now = Date.now();
  const body = req.body ?? {};
  try {
    switch (`${req.method} ${req.path}`) {
      case "POST /readings": {
        const r = Reading.parse(body);
        if (r.stationId !== stationId) { res.status(403).json({ ok: false, error: "station mismatch" }); return; }
        // This node has ONLY a turbidity probe. Keep legacy numeric fields at zero for
        // backwards-compatible shared types, and mark only turbidity as installed.
        // The web UI and detection engine must ignore every uninstalled field.
        const reading = {
          stationId: r.stationId, ts: now,
          ph: 0, turbidity: r.turbidity, ec: 0, tds: 0, tempC: 0, levelCm: 0, flowLs: 0,
          availableSensors: ["turbidity"], turbidityUnit: r.turbidityUnit,
          ...(r.turbidityADC !== undefined ? { turbidityADC: r.turbidityADC } : {}),
          ...(r.turbidityVoltage !== undefined ? { turbidityVoltage: r.turbidityVoltage } : {}),
          ...(r.turbidityCondition ? { turbidityCondition: r.turbidityCondition } : {}),
        };
        const node = rtdb().ref(`live/stations/${stationId}`);
        const recent = ((await node.child("recent").get()).val() as unknown[] | null) ?? [];
        await node.update({ reading, recent: [...recent, reading].slice(-12) });   // triggers processReading
        const lastStored = (await node.child("lastStored").get()).val() as number | null;
        if (!lastStored || now - lastStored > 60_000) {                            // downsample history to 1/min
          await Promise.all([db().collection("sensorReadings").add({ ...reading, deviceId }), node.child("lastStored").set(now)]);
        }
        res.json({ ok: true, serverTime: now }); return;
      }
      case "POST /status": {
        const s = Status.parse(body);
        await rtdb().ref(`live/devices/${deviceId}`).update({ ...s, stationId, online: true, lastSeen: now });
        await resolveAlert(`${stationId}:comms-loss`);
        res.json({ ok: true, serverTime: now }); return;
      }
      case "POST /valve": {
        const v = Valve.parse(body);
        await rtdb().ref(`live/valves/${v.gateId}`).update({ gateId: v.gateId, stationId, feedback: v.position, limitSwitches: { normal: v.limitNormal, tank: v.limitTank }, emergencyOverride: v.emergency, ts: now, localInterlock: v.localInterlock ?? null });
        res.json({ ok: true }); return;
      }
      case "POST /tank": {
        const t = Tank.parse(body); const s = await loadSettings();
        const pct = Math.min(100, Math.max(0, (t.levelCm / s.tank.heightCm) * 100));
        const prev = ((await rtdb().ref("live/tank/volumeL").get()).val() as number | null) ?? 0;
        const volumeL = Math.round((pct / 100) * s.tank.capacityL);
        await rtdb().ref("live/tank").update({
          capacityL: s.tank.capacityL, heightCm: s.tank.heightCm, levelCm: t.levelCm, levelPct: pct, volumeL, availableL: s.tank.capacityL - volumeL,
          floatSwitchFull: t.floatFull, sensorOk: t.sensorOk, status: tankStatusOf(pct, t.floatFull, t.sensorOk, s.tank.highPct, s.tank.criticalPct), fillRateLpm: Math.max(0, volumeL - prev), ts: now,
        });
        res.json({ ok: true }); return;
      }
      case "GET /commands": {
        const snap = await rtdb().ref(`commands/${deviceId}`).orderByChild("state").equalTo("authorized").limitToFirst(1).get();
        const val = snap.val() as Record<string, { id: string; gateId: string; target: string; expiresAt: number }> | null;
        let cmd = val ? Object.values(val)[0] : null;
        if (cmd && cmd.expiresAt < now) {
          await rtdb().ref(`commands/${deviceId}/${cmd.id}/state`).set("timeout");
          await logState(cmd.id, "timeout", "Expired before delivery");
          cmd = null;
        }
        if (cmd) { await rtdb().ref(`commands/${deviceId}/${cmd.id}/state`).set("sent"); await logState(cmd.id, "sent", "Delivered to controller"); }
        res.json({ ok: true, command: cmd }); return;
      }
      case "POST /commands/ack": {
        const a = Ack.parse(body); const ref = rtdb().ref(`commands/${deviceId}/${a.commandId}`);
        const cmd = (await ref.get()).val() as { target: string; state: string } | null;
        if (!cmd) { res.status(404).json({ ok: false, error: "unknown command" }); return; }
        // SUCCESS IS ONLY DECLARED WHEN THE MEASURED POSITION MATCHES THE TARGET.
        let state: string = a.state; let note = a.error;
        if (a.state === "confirmed" && a.position !== cmd.target) { state = "failed"; note = `Reported position "${a.position}" does not match target "${cmd.target}"`; }
        await ref.update({ state }); await logState(a.commandId, state, note ?? (state === "confirmed" ? `Controller reported position: ${a.position}` : undefined));
        res.json({ ok: true, state }); return;
      }
      default: res.status(404).json({ ok: false, error: "not found" });
    }
  } catch (e) {
    if (e instanceof z.ZodError) { res.status(400).json({ ok: false, error: "invalid payload", issues: e.issues.map((i) => i.path.join(".")) }); return; }
    console.error(e); res.status(500).json({ ok: false, error: "server error" });
  }
});
