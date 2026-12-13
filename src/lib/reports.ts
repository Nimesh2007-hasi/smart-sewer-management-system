import { STATIONS } from "./network";

export type Period = "daily" | "weekly" | "monthly";

export interface ReportPoint {
  ts: number; label: string; ph: number; turbidity: number; ec: number; tds: number; tempC: number;
  abnormal: number; divertedL: number; tankPct: number;
}
export interface Report {
  period: Period; simulated: true; points: ReportPoint[];
  diversions: { ts: number; trigger: string; volumeL: number; durationMin: number }[];
  uptime: { deviceId: string; station: string; uptimePct: number }[];
  summary: { abnormalReadings: number; diversionCount: number; divertedL: number; avgUptime: number; peakTankPct: number };
}

function mulberry32(a: number) {
  return () => { a |= 0; a = (a + 0x6d2b79f5) | 0; let t = Math.imul(a ^ (a >>> 15), 1 | a); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
}

/**
 * DEMO ONLY. Produces deterministic synthetic history so the reports UI can be exercised.
 * Live mode (Stage 7) replaces this with Firestore aggregates written by a scheduled Cloud Function.
 */
export function buildReport(period: Period, now: number): Report {
  const cfg = { daily: { n: 24, step: 3.6e6 }, weekly: { n: 7, step: 8.64e7 }, monthly: { n: 30, step: 8.64e7 } }[period];
  const rnd = mulberry32({ daily: 11, weekly: 23, monthly: 37 }[period]);
  const points: ReportPoint[] = [];
  const diversions: Report["diversions"] = [];
  let tank = 30;
  for (let i = cfg.n - 1; i >= 0; i--) {
    const ts = now - i * cfg.step;
    const d = new Date(ts);
    const label = period === "daily" ? `${String(d.getHours()).padStart(2, "0")}:00` : d.toLocaleDateString("en-GB", { day: "2-digit", month: "short" });
    const spike = rnd() > 0.88;
    const divertedL = spike ? Math.round((2500 + rnd() * 6000) * (period === "daily" ? 1 : 3)) : 0;
    tank = Math.min(92, tank + divertedL / 500);
    if (tank > 75 && rnd() > 0.5) tank = 12;
    if (divertedL) diversions.push({ ts, trigger: rnd() > 0.5 ? "auto" : "manual", volumeL: divertedL, durationMin: Math.round(8 + rnd() * 40) });
    points.push({
      ts, label,
      ph: +(7.2 + (rnd() - 0.5) * 0.7 - (spike ? 1.4 : 0)).toFixed(2),
      turbidity: Math.round(170 + rnd() * 60 + (spike ? 280 : 0)),
      ec: Math.round(1050 + rnd() * 160 + (spike ? 900 : 0)),
      tds: Math.round(580 + rnd() * 90 + (spike ? 480 : 0)),
      tempC: +(27 + rnd() * 2).toFixed(1),
      abnormal: spike ? Math.round(3 + rnd() * 9) : Math.round(rnd() * 1.4),
      divertedL, tankPct: Math.round(tank),
    });
  }
  const uptime = STATIONS.map((s) => ({ deviceId: s.deviceId, station: s.name, uptimePct: +(97 + rnd() * 2.9).toFixed(1) }));
  return {
    period, simulated: true, points, diversions, uptime,
    summary: {
      abnormalReadings: points.reduce((a, p) => a + p.abnormal, 0),
      diversionCount: diversions.length,
      divertedL: points.reduce((a, p) => a + p.divertedL, 0),
      avgUptime: +(uptime.reduce((a, u) => a + u.uptimePct, 0) / uptime.length).toFixed(1),
      peakTankPct: Math.max(...points.map((p) => p.tankPct)),
    },
  };
}
