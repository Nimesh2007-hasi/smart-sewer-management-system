import type { RoutePosition, TankState, TankStatus, ValveState } from "./types";

/**
 * Cloud-side pre-flight check for diversion commands.
 *
 * IMPORTANT: this is an advisory layer. The ESP32 controller MUST run its own
 * independent tank-full / overflow / sensor-failure interlocks (see firmware) and
 * must refuse or reverse a command that violates them, whatever the cloud says.
 */
export interface GuardInput {
  target: RoutePosition;
  tank: TankState | null;
  valve: ValveState | null;
  deviceOnline: boolean;
  demoMode: boolean;
  now: number;
  settings: { criticalPct: number; minAvailableL: number; telemetryMaxAgeMs: number };
}
export interface GuardCheck { id: string; label: string; pass: boolean; detail: string; blocking: boolean }
export interface GuardResult { allowed: boolean; physical: boolean; checks: GuardCheck[]; reasons: string[] }

export function tankStatusOf(levelPct: number, floatFull: boolean, sensorOk: boolean, highPct: number, criticalPct: number): TankStatus {
  if (!sensorOk) return "sensor-fault";
  if (floatFull || levelPct >= 100) return "full";
  if (levelPct >= criticalPct) return "critical";
  if (levelPct >= highPct) return "high";
  return "normal";
}

export function evaluateGuard(i: GuardInput): GuardResult {
  const checks: GuardCheck[] = [];
  const add = (id: string, label: string, pass: boolean, detail: string, blocking = true) =>
    checks.push({ id, label, pass, detail, blocking });
  const v = i.valve;
  const t = i.tank;

  add("emergency", "Emergency override is not active", !v?.emergencyOverride,
    v?.emergencyOverride ? "Emergency override holds the gate on the normal route." : "Not active.", i.target === "tank");

  if (i.target === "normal") {
    // Returning to the normal route is the safe direction: never blocked by tank checks.
    add("route", "Gate is not already on the normal route", v?.feedback !== "normal",
      v?.feedback === "normal" ? "Valve feedback already reports the normal route." : `Valve feedback: ${v?.feedback ?? "unknown"}.`, false);
    add("device", "Controller reachable", i.deviceOnline,
      i.deviceOnline ? "Controller is online." : "Controller offline — it will fall back to the normal route by itself (safe failure mode).", false);
  } else {
    const fresh = (ts?: number) => !!ts && i.now - ts <= i.settings.telemetryMaxAgeMs;
    add("device", "Controller online", i.deviceOnline, i.deviceOnline ? "Controller is online." : "No recent communication from the controller.");
    add("valve-fresh", "Valve feedback is current", fresh(v?.ts), fresh(v?.ts) ? "Feedback is current." : "Valve feedback is stale.");
    add("valve-known", "Gate position is known", !!v && (v.feedback === "normal" || v.feedback === "tank"),
      `Valve feedback: ${v?.feedback ?? "unknown"}.`);
    add("route", "Gate is not already diverting", v?.feedback !== "tank", v?.feedback === "tank" ? "Already on the holding-tank route." : "Gate is on the normal route.");
    add("tank-fresh", "Tank telemetry is current", fresh(t?.ts), fresh(t?.ts) ? "Tank level is current." : "Tank level data is stale.");
    add("tank-sensor", "Tank level sensor healthy", !!t?.sensorOk, t?.sensorOk ? "Level sensor reports OK." : "Level sensor fault or missing.");
    add("tank-float", "Overflow float switch not tripped", !t?.floatSwitchFull, t?.floatSwitchFull ? "Independent float switch reports FULL." : "Float switch clear.");
    add("tank-level", `Tank level below ${i.settings.criticalPct}%`, !!t && t.levelPct < i.settings.criticalPct,
      t ? `Tank is ${t.levelPct.toFixed(1)}% full.` : "No tank data.");
    add("tank-capacity", `At least ${i.settings.minAvailableL.toLocaleString()} L available`, !!t && t.availableL >= i.settings.minAvailableL,
      t ? `${Math.round(t.availableL).toLocaleString()} L available.` : "No tank data.");
  }
  if (i.demoMode) add("demo", "Physical actuation", true, "Demo mode: command is virtual. No physical valve will move.", false);

  const failed = checks.filter((c) => c.blocking && !c.pass);
  return { allowed: failed.length === 0, physical: !i.demoMode, checks, reasons: failed.map((c) => c.detail) };
}
