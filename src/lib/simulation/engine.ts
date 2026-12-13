import { DEFAULT_SETTINGS } from "@/shared/defaults";
import { evaluate } from "@/shared/detection";
import { evaluateGuard, tankStatusOf, type GuardResult } from "@/shared/guard";
import type {
  ActivityItem, Alert, AlertKind, CommandState, Device, DiversionCommand, DisposalRecord, Finding,
  Reading, RoutePosition, Severity, Snapshot, Station, SystemSettings, TankState, ValveState,
} from "@/shared/types";
import { GATE_ID, SENSOR_KEYS, STATIONS } from "@/lib/network";

/**
 * Browser-side simulator used in DEMO mode (Stage 1).
 *
 * It deliberately runs the SAME detection rules and the SAME diversion guard as the
 * production path, and models the same safety behaviour:
 *   - a command is only "confirmed" when the (simulated) controller reports the valve position,
 *   - a local tank-full interlock overrides the cloud,
 *   - demo mode never actuates anything physical.
 */
export type AnomalyKind = "ph-low" | "ph-high" | "turbidity" | "ec" | "temp";
interface Anomaly { kind: AnomalyKind; age: number; duration: number }

const BASE: Record<string, { ph: number; turb: number; ec: number; temp: number; level: number; flow: number }> = {
  "ST-01": { ph: 7.3, turb: 160, ec: 1050, temp: 27.5, level: 38, flow: 42 },
  "ST-02": { ph: 7.2, turb: 175, ec: 1100, temp: 27.8, level: 41, flow: 55 },
  "ST-03": { ph: 7.1, turb: 190, ec: 1180, temp: 28.1, level: 44, flow: 68 },
  "ST-04": { ph: 7.2, turb: 185, ec: 1150, temp: 28.0, level: 46, flow: 71 },
  "ST-05": { ph: 7.3, turb: 170, ec: 1090, temp: 27.6, level: 43, flow: 66 },
  "ST-06": { ph: 7.4, turb: 150, ec: 1000, temp: 27.2, level: 40, flow: 62 },
};
const TERMINAL: CommandState[] = ["confirmed", "failed", "timeout", "rejected"];
const SEV: Severity[] = ["info", "warning", "critical"];
const TICK_MS = 2000;
const r1 = (n: number) => Math.round(n * 10) / 10;
const r2 = (n: number) => Math.round(n * 100) / 100;
const noise = (s: number) => (Math.random() + Math.random() - 1) * s;
const clamp = (n: number, a: number, b: number) => Math.min(b, Math.max(a, n));

export class SimulationEngine {
  private s: Snapshot;
  private anomalies = new Map<string, Anomaly>();
  private offline = new Set<string>();
  private steps = new Map<string, number>();
  private move: { target: RoutePosition; ticks: number } | null = null;
  private valveFault = false;
  private seq = 100;
  private cleanTicks = 0;
  private autoCooldown = 0;
  private prevFb: ValveState["feedback"] = "normal";
  private openEventId: string | null = null;
  private lastTrigger: "manual" | "auto" | "local-safety" = "manual";
  private lastReason = "";

  constructor(now = Date.now()) {
    const settings: SystemSettings = structuredClone(DEFAULT_SETTINGS);
    const devices: Device[] = STATIONS.map((st, i) => ({
      id: st.deviceId, stationId: st.id, name: `${st.name} controller`, online: true, lastSeen: now,
      firmware: i === 5 ? "1.3.2" : "1.4.0", rssi: -52 - i * 4, uptimeS: 86400 * (3 + i),
      power: { source: i === 5 ? "solar" : "mains", batteryPct: i === 5 ? 78 : undefined, ok: true },
      sensors: SENSOR_KEYS.map((sensor) => ({ sensor, ok: true })),
    }));
    const cap = settings.tank.capacityL;
    const tank: TankState = {
      capacityL: cap, heightCm: settings.tank.heightCm, levelCm: 0, levelPct: 0, volumeL: 0, availableL: cap,
      floatSwitchFull: false, sensorOk: true, status: "normal", fillRateLpm: 0, lastEmptiedAt: now - 9 * 86400e3, ts: now,
    };
    const valve: ValveState = {
      gateId: GATE_ID, label: "Diversion gate G-01", stationId: "ST-04", commanded: "normal", feedback: "normal",
      limitSwitches: { normal: true, tank: false }, emergencyOverride: false, ts: now,
    };
    const disposals: DisposalRecord[] = [
      { id: "DP-003", date: now - 9 * 86400e3, volumeL: 31200, method: "Tanker transfer", destination: "Municipal treatment works (inlet)", operator: "Operator A", notes: "Routine emptying after pH event." },
      { id: "DP-002", date: now - 27 * 86400e3, volumeL: 18400, method: "Tanker transfer", destination: "Municipal treatment works (inlet)", operator: "Operator B" },
      { id: "DP-001", date: now - 52 * 86400e3, volumeL: 9800, method: "Licensed contractor", destination: "Industrial effluent plant", operator: "Operator A", notes: "Contained sample sent to laboratory." },
    ];
    this.s = {
      ts: now, stations: structuredClone(STATIONS), devices, readings: {}, history: {}, tank, tankHistory: [], valve,
      commands: [],
      diversionEvents: [
        { id: "DE-003", gateId: GATE_ID, stationId: "ST-04", startedAt: now - 9.2 * 86400e3, endedAt: now - 9.15 * 86400e3, trigger: "auto", reason: "Critical pH excursion upstream", startVolumeL: 4000, volumeL: 6200 },
        { id: "DE-002", gateId: GATE_ID, stationId: "ST-04", startedAt: now - 27.4 * 86400e3, endedAt: now - 27.35 * 86400e3, trigger: "manual", reason: "Visible discharge reported", startVolumeL: 2000, volumeL: 3900 },
      ],
      alerts: [], activity: [], disposals, settings,
    };
    this.refreshTank(34);
    for (const st of STATIONS) {
      const h: Reading[] = [];
      for (let i = 60; i > 0; i--) h.push(this.makeReading(st.id, now - i * TICK_MS));
      this.s.history[st.id] = h;
      this.s.readings[st.id] = h[h.length - 1];
    }
    for (let i = 60; i > 0; i--) this.s.tankHistory.push({ ts: now - i * TICK_MS, levelPct: 34 });
    this.log("system", "Simulator started — all values are simulated and no physical actuation is possible.");
  }

  snapshot(): Snapshot { return structuredClone(this.s); }

  /* ------------------------------------------------------------------ tick */
  tick(now = Date.now()) {
    const s = this.s;
    s.ts = now;
    for (const st of STATIONS) {
      const dev = s.devices.find((d) => d.id === st.deviceId)!;
      if (this.offline.has(dev.id)) { dev.online = false; continue; }
      dev.online = true; dev.lastSeen = now; dev.uptimeS += 2;
      const a = this.anomalies.get(st.id);
      const rd = this.makeReading(st.id, now, a);
      if (a) { a.age++; if (a.age > a.duration + 4) this.anomalies.delete(st.id); }
      s.readings[st.id] = rd;
      const h = s.history[st.id]; h.push(rd); if (h.length > 150) h.shift();
    }
    // The gate controller reports valve status every cycle while it is online.
    const gateDev = s.devices.find((d) => d.stationId === s.valve.stationId)!;
    if (gateDev.online) s.valve.ts = now;
    this.advanceCommands(now);
    this.advanceMove(now);
    this.fillTank(now);
    this.localInterlock(now);
    this.detect(now);
    this.tankAlerts(now);
    this.deviceAlerts(now);
    this.autoMode();
    this.trackEvents(now);
  }

  /* -------------------------------------------------------------- readings */
  private makeReading(stationId: string, ts: number, a?: Anomaly): Reading {
    const b = BASE[stationId];
    const d = new Date(ts);
    const diurnal = Math.sin(((d.getHours() + d.getMinutes() / 60 - 6) / 24) * Math.PI * 2);
    let ph = b.ph + 0.15 * diurnal + noise(0.08);
    let turb = b.turb * (1 + 0.12 * diurnal) + noise(b.turb * 0.04);
    let ec = b.ec * (1 + 0.08 * diurnal) + noise(b.ec * 0.015);
    let temp = b.temp + 1.2 * diurnal + noise(0.15);
    if (a) {
      const ramp = Math.min(1, (a.age + 1) / 4);
      const decay = a.age > a.duration ? Math.max(0, 1 - (a.age - a.duration) / 4) : 1;
      const f = ramp * decay;
      if (a.kind === "ph-low") ph -= 3.3 * f;
      if (a.kind === "ph-high") ph += 3.6 * f;
      if (a.kind === "turbidity") turb *= 1 + 4 * f;
      if (a.kind === "ec") ec *= 1 + 2.5 * f;
      if (a.kind === "temp") temp += 12 * f;
    }
    return {
      stationId, ts, ph: r2(ph), turbidity: r1(turb), ec: Math.round(ec), tds: Math.round(ec * 0.55 + noise(8)),
      tempC: r1(temp), levelCm: r1(b.level * (1 + 0.1 * diurnal) + noise(0.8)), flowLs: r1(b.flow * (1 + 0.2 * diurnal) + noise(b.flow * 0.03)),
    };
  }

  /* ------------------------------------------------------------ detection */
  private detect(now: number) {
    for (const st of STATIONS) {
      if (this.offline.has(st.deviceId)) continue;
      this.syncFindings(st, evaluate(this.s.history[st.id], this.s.settings.detection), now);
    }
  }

  private syncFindings(st: Station, findings: Finding[], now: number) {
    const last = this.s.readings[st.id];
    const values = { ph: last.ph, turbidity: last.turbidity, ec: last.ec, tds: last.tds, tempC: last.tempC };
    const seen = new Set<string>();
    for (const f of findings) {
      const kind: AlertKind = f.ruleId.startsWith("sensor-fault") ? "sensor" : "water-quality";
      seen.add(`${st.id}:${f.ruleId}`);
      this.upsertAlert({ stationId: st.id, stationName: st.name, kind, ruleId: f.ruleId, severity: f.severity, title: f.title, detail: f.detail, values, recommendation: f.recommendation }, now);
    }
    for (const a of this.s.alerts) {
      if (a.stationId === st.id && (a.kind === "water-quality" || a.kind === "sensor") && a.status !== "resolved" && !seen.has(a.key)) this.resolveAlert(a.key, now);
    }
  }

  /* --------------------------------------------------------------- alerts */
  private upsertAlert(p: Omit<Alert, "id" | "key" | "ts" | "status">, now: number) {
    const key = `${p.stationId}:${p.ruleId}`;
    const ex = this.s.alerts.find((a) => a.key === key && a.status !== "resolved");
    if (ex) {
      const escalated = SEV.indexOf(p.severity) > SEV.indexOf(ex.severity);
      Object.assign(ex, { severity: p.severity, detail: p.detail, values: p.values, title: p.title });
      if (escalated) { ex.status = "active"; this.log("alert", `${p.stationName}: ${p.title} escalated to ${p.severity}`); }
      return;
    }
    this.s.alerts.unshift({ ...p, id: `AL-${++this.seq}`, key, ts: now, status: "active" });
    this.log("alert", `${p.stationName}: ${p.title} (${p.severity})`);
    if (this.s.alerts.length > 200) this.s.alerts.pop();
  }

  private resolveAlert(key: string, now: number) {
    const a = this.s.alerts.find((x) => x.key === key && x.status !== "resolved");
    if (!a) return;
    a.status = "resolved"; a.resolvedAt = now;
    this.log("alert", `${a.stationName}: ${a.title} cleared`);
  }

  private tankAlerts(now: number) {
    const t = this.s.tank; const c = this.s.settings.tank;
    const sys = { stationId: "SYSTEM", stationName: "Holding tank", kind: "tank" as const, values: { levelPct: r1(t.levelPct), availableL: t.availableL } };
    const rec = "Arrange emptying and disposal. Do not divert further wastewater into the tank until capacity is restored.";
    if (t.levelPct >= c.criticalPct || t.floatSwitchFull) {
      this.upsertAlert({ ...sys, ruleId: "tank-critical", severity: "critical", title: "Holding tank critically full", detail: `Tank is ${t.levelPct.toFixed(1)}% full (${Math.round(t.availableL).toLocaleString()} L left). Diversion is blocked.`, recommendation: rec }, now);
      this.resolveAlert("SYSTEM:tank-high", now);
    } else if (t.levelPct >= c.highPct) {
      this.upsertAlert({ ...sys, ruleId: "tank-high", severity: "warning", title: "Holding tank level high", detail: `Tank is ${t.levelPct.toFixed(1)}% full, approaching capacity.`, recommendation: rec }, now);
      this.resolveAlert("SYSTEM:tank-critical", now);
    } else {
      this.resolveAlert("SYSTEM:tank-high", now); this.resolveAlert("SYSTEM:tank-critical", now); this.resolveAlert("SYSTEM:local-interlock", now);
    }
  }

  private deviceAlerts(now: number) {
    for (const d of this.s.devices) {
      const st = STATIONS.find((x) => x.id === d.stationId)!;
      if (!d.online) {
        this.upsertAlert({ stationId: st.id, stationName: st.name, kind: "device", ruleId: "comms-loss", values: {}, severity: d.id === "ESP32-04" ? "critical" : "warning", title: "Communication lost", detail: `${d.id} has not reported since ${new Date(d.lastSeen).toLocaleTimeString("en-GB")}. The controller keeps running its local safety logic.`, recommendation: "Check power and network at the station. Readings from this station are shown as stale." }, now);
      } else this.resolveAlert(`${st.id}:comms-loss`, now);
    }
  }

  acknowledgeAlert(id: string, by: string) {
    const a = this.s.alerts.find((x) => x.id === id);
    if (a && a.status === "active") { a.status = "acknowledged"; a.acknowledgedBy = by; a.acknowledgedAt = Date.now(); this.log("alert", `${a.title} acknowledged by ${by}`); }
  }

  /* ------------------------------------------------------------ diversion */
  guard(target: RoutePosition): GuardResult {
    const dev = this.s.devices.find((d) => d.stationId === this.s.valve.stationId)!;
    return evaluateGuard({
      target, tank: this.s.tank, valve: this.s.valve, deviceOnline: dev.online, demoMode: this.s.settings.demoMode, now: Date.now(),
      settings: { criticalPct: this.s.settings.tank.criticalPct, minAvailableL: this.s.settings.tank.minAvailableL, telemetryMaxAgeMs: this.s.settings.staleAfterSec * 1000 },
    });
  }

  requestDiversion(target: RoutePosition, by: string, reason: string, source: "manual" | "auto" = "manual") {
    const now = Date.now();
    const busy = this.s.commands.some((c) => !TERMINAL.includes(c.state));
    const cmd: DiversionCommand = {
      id: `CMD-${++this.seq}`, gateId: GATE_ID, target, source, requestedBy: by, reason, state: "requested",
      stateLog: [{ state: "requested", ts: now }], createdAt: now, expiresAt: now + 30000, demo: this.s.settings.demoMode,
    };
    this.s.commands.unshift(cmd);
    if (this.s.commands.length > 30) this.s.commands.pop();
    const g = this.guard(target);
    if (busy || !g.allowed) {
      const reasons = busy ? ["Another command is still in progress."] : g.reasons;
      this.setState(cmd, "rejected", reasons.join(" "));
      this.log("valve", `Command ${cmd.id} (${target}) rejected: ${reasons[0]}`);
      return { ok: false, reasons, commandId: cmd.id };
    }
    this.setState(cmd, "authorized", "Pre-flight checks passed");
    this.log("valve", `${by} requested ${target === "tank" ? "diversion to holding tank" : "return to normal route"} (${cmd.id})`);
    return { ok: true, reasons: [] as string[], commandId: cmd.id };
  }

  private setState(c: DiversionCommand, state: CommandState, note?: string) { c.state = state; c.stateLog.push({ state, ts: Date.now(), note }); }

  /** Simulates the ESP32 polling for, executing and confirming a command. The gate moves only after "executing". */
  private advanceCommands(now: number) {
    const v = this.s.valve;
    for (const c of this.s.commands) {
      if (TERMINAL.includes(c.state)) continue;
      const step = (this.steps.get(c.id) ?? 0) + 1;
      this.steps.set(c.id, step);
      if (step === 1) this.setState(c, "sent", "Delivered to controller");
      else if (step === 2) { this.setState(c, "executing", "Controller driving the actuator"); v.commanded = c.target; v.feedback = "moving"; v.limitSwitches = { normal: false, tank: false }; v.ts = now; }
      else if (step === 4 && !this.valveFault) {
        v.feedback = c.target; v.limitSwitches = { normal: c.target === "normal", tank: c.target === "tank" }; v.ts = now;
        this.setState(c, "confirmed", `Controller reported position: ${c.target}`);
        this.lastTrigger = c.source; this.lastReason = c.reason;
        this.log("valve", `Gate confirmed on ${c.target === "tank" ? "holding-tank" : "normal"} route (${c.id})`);
      } else if (step >= 7 && this.valveFault) {
        this.setState(c, "timeout", "No valve-position confirmation received");
        v.feedback = "fault"; v.commanded = "normal"; v.ts = now;
        this.upsertAlert({ stationId: v.stationId, stationName: v.label, kind: "diversion", ruleId: "valve-unconfirmed", severity: "critical", title: "Gate position not confirmed", detail: `Command ${c.id} was not confirmed by the controller. The real gate position is unknown.`, values: {}, recommendation: "Inspect the gate locally. Treat the position as unknown until feedback is restored." }, now);
        this.log("valve", `Command ${c.id} timed out — gate position unconfirmed`);
      }
    }
  }

  private advanceMove(now: number) {
    if (!this.move) return;
    if (--this.move.ticks > 0) return;
    const v = this.s.valve; const target = this.move.target;
    v.feedback = target; v.commanded = target; v.limitSwitches = { normal: target === "normal", tank: target === "tank" }; v.ts = now;
    this.move = null;
  }

  private startLocalReturn(reason: string, trigger: "local-safety" | "manual" = "local-safety") {
    const v = this.s.valve; const now = Date.now();
    for (const c of this.s.commands) if (!TERMINAL.includes(c.state)) this.setState(c, "failed", "Cancelled: " + reason);
    v.commanded = "normal"; v.feedback = "moving"; v.limitSwitches = { normal: false, tank: false }; v.ts = now;
    this.move = { target: "normal", ticks: 2 };
    this.lastTrigger = trigger; this.lastReason = reason;
    this.log("valve", reason);
  }

  private localInterlock(now: number) {
    const t = this.s.tank; const v = this.s.valve;
    const full = t.levelPct >= this.s.settings.tank.criticalPct || t.floatSwitchFull;
    if (full && (v.feedback === "tank" || (v.feedback === "moving" && v.commanded === "tank")) && !this.move) {
      this.startLocalReturn("Local tank-full interlock tripped — gate returned to normal route");
      this.upsertAlert({ stationId: "SYSTEM", stationName: "Diversion gate", kind: "diversion", ruleId: "local-interlock", severity: "critical", title: "Tank-full protection engaged", detail: "The controller closed the holding-tank route on its own because the tank reached its critical level.", values: { levelPct: r1(t.levelPct) }, recommendation: "Empty the tank before allowing further diversion." }, now);
    }
  }

  setEmergency(on: boolean, by: string) {
    const v = this.s.valve; const now = Date.now();
    v.emergencyOverride = on;
    if (on) {
      if (v.feedback !== "normal") this.startLocalReturn(`Emergency override engaged by ${by} — gate forced to normal route`, "manual");
      this.upsertAlert({ stationId: "SYSTEM", stationName: "Diversion gate", kind: "system", ruleId: "emergency", severity: "critical", title: "Emergency override active", detail: `Engaged by ${by}. Diversion is blocked until the override is cleared.`, values: {}, recommendation: "Clear the override only after the cause is resolved." }, now);
    } else { this.resolveAlert("SYSTEM:emergency", now); this.log("system", `Emergency override cleared by ${by}`); }
  }

  private autoMode() {
    if (this.autoCooldown > 0) { this.autoCooldown--; return; }
    const s = this.s;
    if (s.settings.operatingMode !== "auto" || s.valve.emergencyOverride || this.move) return;
    if (s.commands.some((c) => !TERMINAL.includes(c.state))) return;
    const crit = s.alerts.some((a) => a.status !== "resolved" && a.kind === "water-quality" && a.severity === "critical" && STATIONS.find((x) => x.id === a.stationId)?.diversionGateId === GATE_ID);
    if (crit) {
      this.cleanTicks = 0;
      if (s.valve.feedback === "normal") { this.requestDiversion("tank", "Automatic rule", "Critical water-quality condition upstream of G-01", "auto"); this.autoCooldown = 10; }
    } else if (s.valve.feedback === "tank" && ++this.cleanTicks >= 8) {
      this.cleanTicks = 0; this.requestDiversion("normal", "Automatic rule", "Upstream conditions cleared", "auto"); this.autoCooldown = 10;
    }
  }

  private trackEvents(now: number) {
    const fb = this.s.valve.feedback; const t = this.s.tank;
    if (fb === "tank" && this.prevFb !== "tank") {
      const id = `DE-${++this.seq}`; this.openEventId = id;
      this.s.diversionEvents.unshift({ id, gateId: GATE_ID, stationId: this.s.valve.stationId, startedAt: now, trigger: this.lastTrigger, reason: this.lastReason, startVolumeL: t.volumeL, volumeL: 0 });
    }
    const ev = this.s.diversionEvents.find((e) => e.id === this.openEventId);
    if (ev) {
      ev.volumeL = Math.max(0, t.volumeL - ev.startVolumeL);
      if (fb !== "tank" && this.prevFb === "tank") { ev.endedAt = now; ev.endReason = this.lastTrigger === "local-safety" ? "Local safety interlock" : this.lastReason; this.openEventId = null; }
    }
    this.prevFb = fb;
  }

  /* ----------------------------------------------------------------- tank */
  private refreshTank(levelPct: number) {
    const t = this.s.tank; const c = this.s.settings.tank;
    t.capacityL = c.capacityL; t.heightCm = c.heightCm;
    t.levelPct = clamp(levelPct, 0, 100);
    t.levelCm = r1((t.levelPct / 100) * t.heightCm);
    t.volumeL = Math.round((t.levelPct / 100) * t.capacityL);
    t.availableL = t.capacityL - t.volumeL;
    t.floatSwitchFull = t.levelPct >= 98;
    t.status = tankStatusOf(t.levelPct, t.floatSwitchFull, t.sensorOk, c.highPct, c.criticalPct);
    t.ts = Date.now();
  }

  private fillTank(now: number) {
    const t = this.s.tank;
    const rate = this.s.valve.feedback === "tank" ? 0.7 + noise(0.08) : 0;
    this.refreshTank(t.levelPct + rate);
    t.fillRateLpm = Math.round(((rate / 100) * t.capacityL) / (TICK_MS / 60000));
    this.s.tankHistory.push({ ts: now, levelPct: r2(t.levelPct) });
    if (this.s.tankHistory.length > 300) this.s.tankHistory.shift();
  }

  recordDisposal(r: Omit<DisposalRecord, "id" | "operator">, by: string) {
    const t = this.s.tank;
    this.s.disposals.unshift({ ...r, id: `DP-${String(this.s.disposals.length + 1).padStart(3, "0")}`, operator: by });
    this.refreshTank(Math.max(2, t.levelPct - (r.volumeL / t.capacityL) * 100));
    t.lastEmptiedAt = r.date;
    this.log("tank", `${by} recorded disposal of ${r.volumeL.toLocaleString()} L (${r.method})`);
  }

  /* ------------------------------------------------------------- settings */
  updateSettings(patch: Partial<SystemSettings>) {
    this.s.settings = { ...this.s.settings, ...patch };
    this.refreshTank(this.s.tank.levelPct);
  }
  setOperatingMode(mode: SystemSettings["operatingMode"], by: string) {
    this.s.settings.operatingMode = mode; this.cleanTicks = 0;
    this.log("system", `${by} set operating mode to ${mode}`);
  }

  /* ----------------------------------------------------- demo-only controls */
  injectAnomaly(stationId: string, kind: AnomalyKind) {
    this.anomalies.set(stationId, { kind, age: 0, duration: 24 });
    this.log("system", `Demo: injected "${kind}" at ${stationId}`);
  }
  clearAnomalies() { this.anomalies.clear(); this.log("system", "Demo: cleared injected anomalies"); }
  setDeviceOnline(id: string, online: boolean) {
    if (online) this.offline.delete(id); else this.offline.add(id);
    this.log("device", `Demo: ${id} ${online ? "reconnected" : "disconnected"}`);
  }
  setValveFault(on: boolean) {
    this.valveFault = on;
    this.log("system", `Demo: gate ${on ? "will fail to confirm commands" : "feedback restored"}`);
    const v = this.s.valve;
    if (!on && v.feedback === "fault") {
      v.feedback = "normal"; v.commanded = "normal"; v.limitSwitches = { normal: true, tank: false }; v.ts = Date.now();
      this.resolveAlert(`${v.stationId}:valve-unconfirmed`, Date.now());
    }
  }
  setTankLevel(pct: number) { this.refreshTank(pct); this.log("tank", `Demo: tank level set to ${pct}%`); }
  get valveFaultOn() { return this.valveFault; }
  get offlineIds() { return [...this.offline]; }

  private log(kind: ActivityItem["kind"], text: string) {
    this.s.activity.unshift({ id: `A-${++this.seq}`, ts: Date.now(), kind, text });
    if (this.s.activity.length > 60) this.s.activity.pop();
  }
}
