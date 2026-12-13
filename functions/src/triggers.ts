import { onValueWritten } from "firebase-functions/v2/database";
import { onSchedule } from "firebase-functions/v2/scheduler";
import { db, rtdb, GATE_ID, loadSettings } from "./config";
import { evaluate } from "./shared/detection";
import type { AlertKind, Reading, Severity } from "./shared/types";
import { resolveAlert, upsertAlert } from "./alerts";
import { issueCommand, logState, TERMINAL } from "./commands";

/** Abnormal-condition processing: runs the shared detection rules on every new reading. */
export const processReading = onValueWritten({ ref: "/live/stations/{stationId}/reading" }, async (event) => {
  const stationId = event.params.stationId; const last = event.data.after.val() as Reading | null;
  if (!last) return;
  const [settings, recentS, stSnap] = await Promise.all([loadSettings(), rtdb().ref(`live/stations/${stationId}/recent`).get(), db().doc(`monitoringStations/${stationId}`).get()]);
  const recent = (recentS.val() as Reading[] | null) ?? [];
  const stationName = (stSnap.get("name") as string) ?? stationId;
  const findings = evaluate(recent, settings.detection);
  const values = { turbidity: last.turbidity, ...(last.turbidityADC !== undefined ? { turbidityADC: last.turbidityADC } : {}) };
  const seen = new Set<string>();
  for (const f of findings) {
    seen.add(`${stationId}:${f.ruleId}`);
    const kind: AlertKind = f.ruleId.startsWith("sensor-fault") ? "sensor" : "water-quality";
    await upsertAlert({ stationId, stationName, kind, ruleId: f.ruleId, severity: f.severity, title: f.title, detail: f.detail, values, recommendation: f.recommendation });
  }
  const open = await db().collection("alerts").where("stationId", "==", stationId).where("status", "in", ["active", "acknowledged"]).get();
  for (const d of open.docs) if (["water-quality", "sensor"].includes(d.get("kind")) && !seen.has(d.get("key"))) await resolveAlert(d.get("key"));
  const worst: Severity | "normal" = findings.some((f) => f.severity === "critical") ? "critical" : findings.length ? "warning" : "normal";
  await rtdb().ref(`live/stations/${stationId}/status`).set(worst);

  // Optional automatic diversion. Advisory only: the controller re-validates locally.
  if (worst === "critical" && settings.operatingMode === "auto" && stSnap.get("diversionGateId") === GATE_ID) {
    const valve = (await rtdb().ref(`live/valves/${GATE_ID}`).get()).val();
    const pending = await db().collection("diversionEvents").where("state", "in", ["authorized", "sent", "executing"]).limit(1).get();
    if (valve?.feedback === "normal" && pending.empty) await issueCommand({ gateId: GATE_ID, target: "tank", source: "auto", by: "automatic-rule", reason: `Critical finding at ${stationName}` });
  }
});

/** Tank thresholds → alerts and push notifications. Returns to the normal route when critical (safe direction). */
export const processTank = onValueWritten({ ref: "/live/tank" }, async (event) => {
  const t = event.data.after.val(); if (!t) return;
  const s = await loadSettings(); const base = { stationId: "SYSTEM", stationName: "Holding tank", kind: "tank" as const, values: { levelPct: t.levelPct, availableL: t.availableL } };
  const rec = "Arrange emptying and disposal. Do not divert further wastewater until capacity is restored.";
  if (t.status === "sensor-fault") await upsertAlert({ ...base, ruleId: "tank-sensor", severity: "critical", title: "Tank level sensor fault", detail: "Diversion into the tank is blocked until the sensor is verified.", recommendation: "Inspect the level sensor and float switch." });
  else await resolveAlert("SYSTEM:tank-sensor");
  if (t.levelPct >= s.tank.criticalPct || t.floatSwitchFull) {
    await upsertAlert({ ...base, ruleId: "tank-critical", severity: "critical", title: "Holding tank critically full", detail: `Tank is ${Number(t.levelPct).toFixed(1)}% full. Diversion is blocked.`, recommendation: rec });
    await resolveAlert("SYSTEM:tank-high");
    const valve = (await rtdb().ref(`live/valves/${GATE_ID}`).get()).val();
    if (valve?.feedback === "tank") await issueCommand({ gateId: GATE_ID, target: "normal", source: "auto", by: "tank-protection", reason: "Tank critically full" });
  } else if (t.levelPct >= s.tank.highPct) {
    await upsertAlert({ ...base, ruleId: "tank-high", severity: "warning", title: "Holding tank level high", detail: `Tank is ${Number(t.levelPct).toFixed(1)}% full, approaching capacity.`, recommendation: rec });
    await resolveAlert("SYSTEM:tank-critical");
  } else { await resolveAlert("SYSTEM:tank-high"); await resolveAlert("SYSTEM:tank-critical"); }
  await db().collection("tankRecords").add({ ts: Date.now(), levelPct: t.levelPct, volumeL: t.volumeL, status: t.status });
});

/** Communication-loss and unconfirmed-command watchdog (cloud side; the device has its own local watchdog). */
export const watchdog = onSchedule("every 1 minutes", async () => {
  const now = Date.now(); const s = await loadSettings();
  const devs = (await rtdb().ref("live/devices").get()).val() as Record<string, { online?: boolean; lastSeen: number; stationId: string }> | null;
  for (const [id, d] of Object.entries(devs ?? {})) {
    if (now - d.lastSeen > Math.max(60, s.staleAfterSec * 4) * 1000) {
      if (d.online !== false) await rtdb().ref(`live/devices/${id}/online`).set(false);
      const st = await db().doc(`monitoringStations/${d.stationId}`).get();
      await upsertAlert({ stationId: d.stationId, stationName: (st.get("name") as string) ?? d.stationId, kind: "device", ruleId: "comms-loss", severity: st.get("diversionGateId") === GATE_ID && st.get("isGate") ? "critical" : "warning", title: "Communication lost", detail: `${id} has not reported for over ${Math.round((now - d.lastSeen) / 1000)} s. The controller continues local safety logic.`, values: {}, recommendation: "Check power and network at the station." });
    }
  }
  const cmds = (await rtdb().ref("commands").get()).val() as Record<string, Record<string, { state: string; expiresAt: number }>> | null;
  for (const [deviceId, byId] of Object.entries(cmds ?? {})) for (const [id, c] of Object.entries(byId)) {
    if (!TERMINAL.includes(c.state) && c.expiresAt < now) {
      await rtdb().ref(`commands/${deviceId}/${id}/state`).set("timeout"); await logState(id, "timeout", "No position confirmation received from the controller");
      await upsertAlert({ stationId: "SYSTEM", stationName: "Diversion gate", kind: "diversion", ruleId: "valve-unconfirmed", severity: "critical", title: "Gate position not confirmed", detail: `Command ${id} was not confirmed. The real gate position is unknown.`, values: {}, recommendation: "Inspect the gate locally." });
    }
  }
});
