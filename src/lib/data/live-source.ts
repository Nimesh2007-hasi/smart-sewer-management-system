import { onValue, ref } from "firebase/database";
import { collection, limit, onSnapshot, orderBy, query, doc } from "firebase/firestore";
import type { Alert, Device, DiversionCommand, DisposalRecord, Reading, Snapshot, TankState, ValveState, DiversionEvent } from "@/shared/types";
import { DEFAULT_SETTINGS } from "@/shared/defaults";
import { STATIONS } from "@/lib/network";
import { getDb, getRtdb } from "@/lib/firebase/client";


function emptySnapshot(): Snapshot {
  const now = Date.now(); const s = DEFAULT_SETTINGS;
  const tank: TankState = { capacityL: s.tank.capacityL, heightCm: s.tank.heightCm, levelCm: 0, levelPct: 0, volumeL: 0, availableL: s.tank.capacityL, floatSwitchFull: false, sensorOk: false, status: "sensor-fault", fillRateLpm: 0, lastEmptiedAt: 0, ts: 0 };
  const valve: ValveState = { gateId: "GATE-01", label: "Diversion gate G-01", stationId: "ST-04", commanded: "normal", feedback: "unknown", limitSwitches: { normal: false, tank: false }, emergencyOverride: false, ts: 0 };
  return { ts: now, stations: STATIONS, devices: [], readings: {}, history: {}, tank, tankHistory: [], valve, commands: [], diversionEvents: [], alerts: [], activity: [], disposals: [], settings: structuredClone({ ...s, demoMode: false }) };
}

function normalizeReading(
  raw: Partial<Reading> & {
    tds_ppm?: number;
    ec_uScm?: number;
  },
  stationId: string,
): Reading {
  return {
    stationId,

    ts: Number(raw.ts) || Date.now(),

    ph: Number(raw.ph ?? 0),

    turbidity: Number(raw.turbidity ?? 0),

tds: Number(raw.tds ?? raw.tds_ppm ?? 0),

    ec: Number(raw.ec_uScm ?? raw.ec ?? 0),

    tempC: Number(raw.tempC ?? 0),
    levelCm: Number(raw.levelCm ?? 0),
    flowLs: Number(raw.flowLs ?? 0),

    availableSensors:
      raw.availableSensors ?? ["turbidity"],

    turbidityUnit: raw.turbidityUnit ?? "index",
    turbidityADC: raw.turbidityADC,
    turbidityVoltage: raw.turbidityVoltage,
    turbidityCondition: raw.turbidityCondition,
  };
}



export function subscribeLive(emit: (s: Snapshot) => void): () => void {
  const rt = getRtdb(); const fs = getDb();
  if (!rt || !fs) return () => {};
  const st = emptySnapshot();
  const push = () => { st.ts = Date.now(); emit(structuredClone(st)); };
  const off: (() => void)[] = [];

  off.push(onValue(ref(rt, "live/stations"), (snap) => {
    const v = (snap.val() ?? {}) as Record<string, { reading?: Reading; recent?: Reading[] }>;
    for (const [id, node] of Object.entries(v)) {
      const h = st.history[id] ?? [];
     for (const point of node.recent ?? []) {
  h.push(normalizeReading(point, id));
}

if (node.reading) {
  const reading = normalizeReading(node.reading, id);

  st.readings[id] = reading;
  h.push(reading);

  // Update holding tank from the ultrasonic sensor
  if (id === "ST-01") {
    const raw = node.reading as any;

    const levelCm = Number(raw.levelCm ?? 0);
    const levelPct = Number(raw.levelPct ?? 0);

    st.tank = {
      ...st.tank,

      levelCm,
      levelPct: Math.max(0, Math.min(100, levelPct)),

      // Calculate volume using the configured tank capacity
      volumeL:
        (Math.max(0, Math.min(100, levelPct)) / 100) *
        st.tank.capacityL,

      availableL:
        st.tank.capacityL -
        ((Math.max(0, Math.min(100, levelPct)) / 100) *
          st.tank.capacityL),

      sensorOk: raw.ultrasonicOk === true,
      status:
        raw.ultrasonicOk === true
          ? "normal"
          : "sensor-fault",

      ts: Number(raw.ts) || Date.now(),
    };

    st.tankHistory.push({
      ts: st.tank.ts,
      levelPct: st.tank.levelPct,
    });

    st.tankHistory = st.tankHistory.slice(-300);
  }
}
      const unique = new Map(h.map((point) => [point.ts, point]));
      st.history[id] = [...unique.values()].sort((a, b) => a.ts - b.ts).slice(-500);
    }
    push();
  }));
  off.push(onSnapshot(query(collection(fs, "sensorReadings"), orderBy("ts", "desc"), limit(500)), (q) => {
    const byStation = new Map<string, Reading[]>();
    for (const docSnap of q.docs) {
const point = normalizeReading(
  docSnap.data() as Partial<Reading>,
  String(docSnap.data().stationId ?? ""),
);
      if (!point.stationId || !Number.isFinite(point.ts)) continue;
      const rows = byStation.get(point.stationId) ?? [];
      rows.push(point);
      byStation.set(point.stationId, rows);
    }
    for (const [id, rows] of byStation) {
      const combined = [...(st.history[id] ?? []), ...rows];
      const unique = new Map(combined.map((point) => [point.ts, { ...point, stationId: id }]));
      st.history[id] = [...unique.values()].sort((a, b) => a.ts - b.ts).slice(-500);
    }
    push();
  }));
  off.push(onValue(ref(rt, "live/devices"), (snap) => {
    const v = (snap.val() ?? {}) as Record<string, Partial<Device>>;
    st.devices = Object.entries(v).map(([id, d]) => ({
      id, stationId: d.stationId ?? STATIONS.find((s) => s.deviceId === id)?.id ?? "", name: d.name ?? id, online: !!d.online,
      lastSeen: d.lastSeen ?? 0, firmware: d.firmware ?? "?", rssi: d.rssi ?? 0, uptimeS: d.uptimeS ?? 0,
      power: d.power ?? { source: "mains", ok: true }, sensors: d.sensors ?? [],
    }));
    push();
  }));
  off.push(onValue(ref(rt, "live/tank"), (snap) => {
    const t = snap.val() as Partial<TankState> | null;
    if (t) { st.tank = { ...st.tank, ...t } as TankState; st.tankHistory.push({ ts: st.tank.ts, levelPct: st.tank.levelPct }); st.tankHistory = st.tankHistory.slice(-300); }
    push();
  }));
  off.push(onValue(ref(rt, "live/valves/GATE-01"), (snap) => {
    const v = snap.val() as Partial<ValveState> | null;
    if (v) st.valve = { ...st.valve, ...v } as ValveState;
    push();
  }));
  off.push(onSnapshot(query(collection(fs, "alerts"), orderBy("ts", "desc"), limit(200)), (q) => {
    st.alerts = q.docs.map((d) => ({ ...(d.data() as Alert), id: d.id }));
    push();
  }));
  off.push(onSnapshot(query(collection(fs, "diversionEvents"), orderBy("createdAt", "desc"), limit(40)), (q) => {
    const rows = q.docs.map((d) => ({ ...(d.data() as DiversionCommand & DiversionEvent), id: d.id }));
    st.commands = rows.filter((r) => r.state) as DiversionCommand[];
    st.diversionEvents = rows.filter((r) => r.state === "confirmed" && r.target === "tank" && r.startedAt).map((r) => r as unknown as DiversionEvent);
    push();
  }));
  off.push(onSnapshot(query(collection(fs, "disposalRecords"), orderBy("date", "desc"), limit(50)), (q) => {
    st.disposals = q.docs.map((d) => ({ ...(d.data() as DisposalRecord), id: d.id }));
    push();
  }));
  off.push(onSnapshot(doc(fs, "systemSettings", "main"), (d) => {
    if (d.exists()) st.settings = { ...st.settings, ...(d.data() as Partial<Snapshot["settings"]>) } as Snapshot["settings"];
    push();
  }));
  return () => off.forEach((f) => f());
}
