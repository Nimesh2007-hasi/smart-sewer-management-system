import type { DetectionConfig, Finding, RangeRule, Reading, SensorKey, Severity } from "./types";

export const DETECTION_DISCLAIMER =
  "These rules flag unusual turbidity readings only. They cannot identify specific chemicals or prove toxicity. Treat every alert as a prompt to investigate and collect a confirmatory sample.";

const RANK: Record<Severity, number> = { info: 0, warning: 1, critical: 2 };
const minSeverity = (s: Severity[]): Severity => s.reduce((a, b) => (RANK[b] < RANK[a] ? b : a));

const PLAUSIBLE = {
  ph: [0, 14], turbidity: [0, 4000], ec: [0, 20000], tds: [0, 10000], tempC: [-5, 80],
} as const;

const median = (v: number[]) => {
  const s = [...v].sort((a, b) => a - b);
  const m = Math.floor(s.length / 2);
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
};

/** Sensors whose recent values are physically implausible or mutually inconsistent. */
export function faultySensors(window: Reading[]): Set<SensorKey> {
  const bad = new Set<SensorKey>();
  const installed = (r: Reading, sensor: SensorKey) => !r.availableSensors || r.availableSensors.includes(sensor);
  const test = (key: keyof typeof PLAUSIBLE, sensor: SensorKey) => {
    if (!window.every((r) => installed(r, sensor))) return;
    const [lo, hi] = PLAUSIBLE[key];
    if (window.some((r) => !Number.isFinite(r[key]) || r[key] < lo || r[key] > hi)) bad.add(sensor);
  };
  test("ph", "ph"); test("turbidity", "turbidity"); test("ec", "ec"); test("tds", "tds"); test("tempC", "temp");
  // TDS is normally 0.3–0.9 × EC. A persistent mismatch means one of the probes is unreliable.
  if (window.every((r) => installed(r, "ec") && installed(r, "tds")) && window.length && window.every((r) => { const k = r.tds / Math.max(r.ec, 1); return k < 0.3 || k > 0.9; })) {
    bad.add("ec"); bad.add("tds");
  }
  return bad;
}

const sevRange = (v: number, c: RangeRule): Severity | null =>
  v <= c.critLow || v >= c.critHigh ? "critical" : v < c.warnLow || v > c.warnHigh ? "warning" : null;
const sevHigh = (v: number, warn: number, crit: number): Severity | null =>
  v >= crit ? "critical" : v >= warn ? "warning" : null;

const REC_CRITICAL =
  "Collect a grab sample for laboratory analysis, inspect upstream inputs, and verify the sensor with a calibration check before drawing conclusions.";
const REC_WARNING = "Watch the trend, check upstream inputs, and schedule a sensor calibration check if the reading persists.";

/**
 * Evaluate one station. `recent` is ordered oldest → newest.
 * An alert needs `consecutiveReadings` consecutive violations (noise rejection),
 * and sensors that fail validation raise a sensor-fault finding instead of a contamination alert.
 */
export function evaluate(recent: Reading[], cfg: DetectionConfig): Finding[] {
  const n = Math.max(1, cfg.consecutiveReadings);
  if (recent.length < n) return [];
  const win = recent.slice(-n);
  const base = recent.slice(-(n + cfg.baselineWindow), -n);
  const last = win[win.length - 1];
  const bad = faultySensors(win);
  const out: Finding[] = [];

  for (const s of bad) {
    out.push({
      ruleId: `sensor-fault:${s}`, sensor: s, severity: "warning", value: NaN,
      title: `Possible ${s.toUpperCase()} sensor fault`,
      detail: `${s.toUpperCase()} values are implausible or inconsistent with related sensors. Readings from this sensor are excluded from detection.`,
      recommendation: "Inspect and recalibrate or replace the probe. Do not rely on this sensor until verified.",
    });
  }

  const all = (fn: (r: Reading) => Severity | null): Severity | null => {
    const sevs = win.map(fn);
    return sevs.every((x) => x !== null) ? minSeverity(sevs as Severity[]) : null;
  };
  const push = (ruleId: string, sensor: SensorKey, sev: Severity | null, title: string, detail: string, value: number) => {
    if (!sev) return;
    out.push({ ruleId, sensor, severity: sev, title, detail, value, recommendation: sev === "critical" ? REC_CRITICAL : REC_WARNING });
  };

  const hasSensor = (sensor: SensorKey) => win.every((r) => !r.availableSensors || r.availableSensors.includes(sensor));

  if (hasSensor("ph") && !bad.has("ph")) {
    push("ph-range", "ph", all((r) => sevRange(r.ph, cfg.ph)), "pH outside expected range",
      `pH ${last.ph.toFixed(2)} on ${n} consecutive readings (expected ${cfg.ph.warnLow}–${cfg.ph.warnHigh}).`, last.ph);
  }
  if (hasSensor("turbidity") && !bad.has("turbidity")) {
    push("turbidity-level", "turbidity", all((r) => sevHigh(r.turbidity, cfg.turbidity.warn, cfg.turbidity.crit)),
      "High turbidity", `Turbidity ${last.turbidity.toFixed(1)} ${last.turbidityUnit === "NTU" ? "NTU" : "cloudiness index"} on ${n} consecutive readings (warning ≥ ${cfg.turbidity.warn}).`, last.turbidity);
    if (base.length >= 3) {
      const b = median(base.map((r) => r.turbidity));
      const jump = all((r) => (r.turbidity > b * (1 + cfg.turbidity.jumpPct / 100) ? "warning" : null));
      push("turbidity-jump", "turbidity", jump, "Sudden turbidity increase",
        `Turbidity rose from a baseline of ${b.toFixed(1)} to ${last.turbidity.toFixed(1)} ${last.turbidityUnit === "NTU" ? "NTU" : "index units"} (+${(b > 0 ? ((last.turbidity - b) / b) * 100 : 0).toFixed(0)}%).`, last.turbidity);
    }
  }
  if (hasSensor("ec") && hasSensor("tds") && !bad.has("ec") && !bad.has("tds")) {
    push("ec-level", "ec", all((r) => sevHigh(r.ec, cfg.ec.warn, cfg.ec.crit)),
      "High conductivity / TDS", `EC ${last.ec.toFixed(0)} µS/cm (TDS ${last.tds.toFixed(0)} ppm) on ${n} consecutive readings.`, last.ec);
    if (base.length >= 3) {
      const b = median(base.map((r) => r.ec));
      const chg = all((r) => (Math.abs(r.ec - b) / b > cfg.ec.changePct / 100 ? "warning" : null));
      push("ec-change", "ec", chg, "Abnormal conductivity change",
        `EC moved from a baseline of ${b.toFixed(0)} to ${last.ec.toFixed(0)} µS/cm.`, last.ec);
    }
  }
  if (hasSensor("temp") && !bad.has("temp")) {
    push("temp-range", "temp", all((r) => sevRange(r.tempC, cfg.temp)), "Unusual water temperature",
      `Temperature ${last.tempC.toFixed(1)} °C on ${n} consecutive readings (expected ${cfg.temp.warnLow}–${cfg.temp.warnHigh} °C).`, last.tempC);
  }
  return out;
}
