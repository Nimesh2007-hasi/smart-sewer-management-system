import type { SystemSettings } from "./types";

/**
 * Demo defaults only. Real thresholds MUST be calibrated for the site, the
 * sensors installed and the local discharge regulations.
 */
export const DEFAULT_SETTINGS: SystemSettings = {
  demoMode: true,
  operatingMode: "manual",
  staleAfterSec: 15,
  detection: {
    consecutiveReadings: 3,
    baselineWindow: 8,
    ph: { warnLow: 6.0, warnHigh: 9.0, critLow: 5.0, critHigh: 10.5 },
    turbidity: { warn: 250, crit: 500, jumpPct: 80 },
    ec: { warn: 1800, crit: 3200, changePct: 60 },
    temp: { warnLow: 15, warnHigh: 35, critLow: 8, critHigh: 42 },
  },
  tank: { capacityL: 50000, heightCm: 250, highPct: 80, criticalPct: 95, minAvailableL: 3000 },
  notifications: { critical: true, warning: true, info: false, push: true },
};
