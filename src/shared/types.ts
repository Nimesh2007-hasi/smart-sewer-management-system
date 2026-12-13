/** Domain types shared by the web app, Cloud Functions and (by shape) the ESP32 firmware. */

export type Severity = "info" | "warning" | "critical";
export type StationStatus = "normal" | "warning" | "critical" | "offline";
export type DataSource = "simulated" | "live";
export type DataQuality = "live" | "simulated" | "stale" | "offline";
export type Role = "admin" | "operator" | "viewer";
export type RoutePosition = "normal" | "tank";
export type ValveFeedback = RoutePosition | "moving" | "fault" | "unknown";
export type OperatingMode = "auto" | "manual";
export type SensorKey = "ph" | "turbidity" | "ec" | "tds" | "temp" | "level" | "flow";

export interface Reading {
  stationId: string;
  ts: number; // epoch ms (server time in live mode)
  ph: number;
  turbidity: number; // ADC-derived cloudiness index unless turbidityUnit is "NTU"
  /** Sensors actually installed and included in this reading. */
  availableSensors?: SensorKey[];
  turbidityUnit?: "index" | "NTU";
  turbidityADC?: number;
  turbidityVoltage?: number;
  turbidityCondition?: "NORMAL" | "SUSPICIOUS" | "HIGHLY CLOUDY";
  ec: number; // µS/cm
  tds: number; // ppm
  tempC: number;
  levelCm: number; // water level in channel
  flowLs: number; // litres / second
}

export interface SensorHealth { sensor: SensorKey; ok: boolean; note?: string }

export interface Station {
  id: string;
  name: string;
  channel: string;
  lat: number;
  lng: number;
  deviceId: string;
  /** Set when this station is upstream of (or at) a diversion gate. */
  diversionGateId?: string;
}

export interface Device {
  id: string;
  stationId: string;
  name: string;
  online: boolean;
  lastSeen: number;
  firmware: string;
  rssi: number;
  uptimeS: number;
  power: { source: "mains" | "battery" | "solar"; batteryPct?: number; ok: boolean };
  sensors: SensorHealth[];
}

export interface Finding {
  ruleId: string;
  sensor: SensorKey;
  severity: Severity;
  title: string;
  detail: string;
  value: number;
  recommendation: string;
}

export type AlertKind = "water-quality" | "sensor" | "device" | "tank" | "diversion" | "system";
export type AlertStatus = "active" | "acknowledged" | "resolved";

export interface Alert {
  id: string;
  key: string; // stationId:ruleId — used to de-duplicate
  stationId: string;
  stationName: string;
  kind: AlertKind;
  ruleId: string;
  severity: Severity;
  title: string;
  detail: string;
  values: Record<string, number>;
  recommendation: string;
  ts: number;
  status: AlertStatus;
  acknowledgedBy?: string;
  acknowledgedAt?: number;
  resolvedAt?: number;
}

export type TankStatus = "normal" | "high" | "critical" | "full" | "sensor-fault";

export interface TankState {
  capacityL: number;
  heightCm: number;
  levelCm: number;
  levelPct: number;
  volumeL: number;
  availableL: number;
  floatSwitchFull: boolean; // independent hardware overflow switch
  sensorOk: boolean;
  status: TankStatus;
  fillRateLpm: number;
  lastEmptiedAt: number;
  ts: number;
}

export interface DisposalRecord {
  id: string;
  date: number;
  volumeL: number;
  method: string;
  destination: string;
  operator: string;
  notes?: string;
}

export interface ValveState {
  gateId: string;
  label: string;
  stationId: string;
  commanded: RoutePosition;
  feedback: ValveFeedback; // what the ESP32 actually measured
  limitSwitches: { normal: boolean; tank: boolean };
  emergencyOverride: boolean;
  ts: number;
}

export type CommandState =
  | "requested" | "authorized" | "sent" | "executing"
  | "confirmed" | "failed" | "timeout" | "rejected";

export interface DiversionCommand {
  id: string;
  gateId: string;
  target: RoutePosition;
  source: "manual" | "auto";
  requestedBy: string;
  reason: string;
  state: CommandState;
  stateLog: { state: CommandState; ts: number; note?: string }[];
  createdAt: number;
  expiresAt: number;
  demo: boolean; // true = virtual only, no physical actuation
}

export interface DiversionEvent {
  id: string;
  gateId: string;
  stationId: string;
  startedAt: number;
  endedAt?: number;
  trigger: "manual" | "auto" | "local-safety";
  reason: string;
  endReason?: string;
  startVolumeL: number;
  volumeL: number;
}

export interface ActivityItem {
  id: string;
  ts: number;
  kind: "alert" | "valve" | "tank" | "device" | "system";
  text: string;
}

/* ---- configuration ---------------------------------------------------- */

export interface RangeRule { warnLow: number; warnHigh: number; critLow: number; critHigh: number }

export interface DetectionConfig {
  /** A condition must hold on this many consecutive readings before an alert is raised. */
  consecutiveReadings: number;
  /** Readings (before the confirmation window) used as the baseline for jump rules. */
  baselineWindow: number;
  ph: RangeRule;
  turbidity: { warn: number; crit: number; jumpPct: number };
  ec: { warn: number; crit: number; changePct: number };
  temp: RangeRule;
}

export interface SystemSettings {
  demoMode: boolean; // true = physical actuation disabled
  operatingMode: OperatingMode;
  staleAfterSec: number;
  detection: DetectionConfig;
  tank: { capacityL: number; heightCm: number; highPct: number; criticalPct: number; minAvailableL: number };
  notifications: { critical: boolean; warning: boolean; info: boolean; push: boolean };
}

/** Everything the UI renders. Produced by the simulator (demo) or Firebase listeners (live). */
export interface Snapshot {
  ts: number;
  stations: Station[];
  devices: Device[];
  readings: Record<string, Reading>;
  history: Record<string, Reading[]>;
  tank: TankState;
  tankHistory: { ts: number; levelPct: number }[];
  valve: ValveState;
  commands: DiversionCommand[];
  diversionEvents: DiversionEvent[];
  alerts: Alert[];
  activity: ActivityItem[];
  disposals: DisposalRecord[];
  settings: SystemSettings;
}
