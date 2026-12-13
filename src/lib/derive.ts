import type { Snapshot, Station, StationStatus, DataSource, DataQuality, ValveFeedback } from "@/shared/types";
import { qualityOf } from "./utils";

export type Tone = "ok" | "warn" | "crit" | "info" | "neutral";

export function stationQuality(s: Snapshot, stationId: string, now: number, source: DataSource, online: boolean): DataQuality {
  return qualityOf(s.readings[stationId]?.ts, now, source, online, s.settings.staleAfterSec);
}

export function stationStatus(s: Snapshot, st: Station, now: number, source: DataSource, online: boolean): StationStatus {
  if (stationQuality(s, st.id, now, source, online) === "offline") return "offline";
  const act = s.alerts.filter((a) => a.stationId === st.id && a.status !== "resolved" && (a.kind === "water-quality" || a.kind === "sensor"));
  if (act.some((a) => a.severity === "critical")) return "critical";
  return act.length ? "warning" : "normal";
}

export function systemStatus(s: Snapshot, statuses: StationStatus[]): { tone: Tone; label: string; reasons: string[] } {
  const reasons: string[] = [];
  const open = s.alerts.filter((a) => a.status !== "resolved");
  const crit = open.filter((a) => a.severity === "critical");
  let tone: Tone = "ok";
  if (crit.length) { tone = "crit"; reasons.push(`${crit.length} critical alert${crit.length > 1 ? "s" : ""}`); }
  if (["critical", "full"].includes(s.tank.status)) { tone = "crit"; reasons.push(`Tank ${s.tank.status}`); }
  if (s.valve.feedback === "fault") { tone = "crit"; reasons.push("Gate position fault"); }
  if (s.valve.emergencyOverride) { tone = "crit"; reasons.push("Emergency override active"); }
  if (tone !== "crit") {
    if (open.length) { tone = "warn"; reasons.push(`${open.length} open alert${open.length > 1 ? "s" : ""}`); }
    if (s.tank.status === "high") { tone = "warn"; reasons.push("Tank level high"); }
    if (statuses.includes("offline")) { tone = "warn"; reasons.push("Station offline"); }
  }
  const label = tone === "crit" ? "Critical" : tone === "warn" ? "Attention needed" : "All systems normal";
  return { tone, label, reasons };
}

export const feedbackLabel = (f: ValveFeedback) =>
  ({ normal: "Normal route", tank: "Diverting to tank", moving: "Gate moving", fault: "Position fault", unknown: "Position unknown" })[f];

export const feedbackTone = (f: ValveFeedback): Tone =>
  f === "normal" ? "ok" : f === "tank" ? "info" : f === "moving" ? "warn" : "crit";
