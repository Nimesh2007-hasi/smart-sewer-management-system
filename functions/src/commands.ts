import { db, rtdb, GATE_ID, loadSettings } from "./config";
import { evaluateGuard } from "./shared/guard";
import type { RoutePosition, TankState, ValveState } from "./shared/types";

export const TERMINAL = ["confirmed", "failed", "timeout", "rejected"];
const COMMAND_TTL_MS = 30_000;

export async function logState(id: string, state: string, note?: string) {
  const { FieldValue } = await import("firebase-admin/firestore");
  await db().doc(`diversionEvents/${id}`).set({ state, stateLog: FieldValue.arrayUnion({ state, ts: Date.now(), note: note ?? null }) }, { merge: true });
}

/**
 * The ONLY place a diversion command is created (manual callable and auto-diversion both use it).
 * Runs the shared safety guard against live tank / valve / device telemetry. Even when it passes,
 * the ESP32 re-checks its own interlocks before moving the gate.
 */
export async function issueCommand(i: { gateId: string; target: RoutePosition; source: "manual" | "auto"; by: string; reason: string }) {
  const settings = await loadSettings();
  const [tankS, valveS, devS] = await Promise.all([
    rtdb().ref("live/tank").get(), rtdb().ref(`live/valves/${i.gateId}`).get(), rtdb().ref("live/devices").get(),
  ]);
  const valve = valveS.val() as ValveState | null;
  const gateStation = (await db().doc(`monitoringStations/${valve?.stationId ?? "ST-04"}`).get()).get("deviceId") as string | undefined;
  const dev = gateStation ? (devS.val() ?? {})[gateStation] : null;
  const now = Date.now();
  const guard = evaluateGuard({
    target: i.target, tank: tankS.val() as TankState | null, valve, deviceOnline: !!dev?.online, demoMode: settings.demoMode, now,
    settings: { criticalPct: settings.tank.criticalPct, minAvailableL: settings.tank.minAvailableL, telemetryMaxAgeMs: settings.staleAfterSec * 1000 },
  });
  const ref = db().collection("diversionEvents").doc();
  if (!gateStation) {
    await ref.set({ gateId: i.gateId, target: i.target, source: i.source, requestedBy: i.by, reason: i.reason, createdAt: now, expiresAt: now, demo: settings.demoMode, state: "rejected", stateLog: [{ state: "rejected", ts: now, note: "Gate controller is not registered" }] });
    return { ok: false as const, reasons: ["Gate controller is not registered."], commandId: ref.id };
  }
  const base = { gateId: i.gateId, target: i.target, source: i.source, requestedBy: i.by, reason: i.reason, createdAt: now, expiresAt: now + COMMAND_TTL_MS, demo: settings.demoMode };

  // Anything that would physically actuate while demo mode is on is refused. Demo is virtual-only.
  if (settings.demoMode) {
    await ref.set({ ...base, state: "rejected", stateLog: [{ state: "rejected", ts: now, note: "Demo mode: physical actuation disabled" }] });
    return { ok: false as const, reasons: ["Demo mode is on: physical actuation is disabled."], commandId: ref.id };
  }
  if (!guard.allowed) {
    await ref.set({ ...base, state: "rejected", stateLog: [{ state: "requested", ts: now }, { state: "rejected", ts: now, note: guard.reasons.join(" ") }] });
    return { ok: false as const, reasons: guard.reasons, commandId: ref.id };
  }
  const deviceId = gateStation;
  await ref.set({ ...base, state: "authorized", stateLog: [{ state: "requested", ts: now }, { state: "authorized", ts: now, note: "Pre-flight checks passed" }] });
  await rtdb().ref(`commands/${deviceId}/${ref.id}`).set({ id: ref.id, gateId: i.gateId, target: i.target, state: "authorized", expiresAt: now + COMMAND_TTL_MS });
  return { ok: true as const, reasons: [] as string[], commandId: ref.id };
}
