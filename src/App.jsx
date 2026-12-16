import { useState, useEffect, useCallback, useRef } from 'react';
import {
  AlertTriangle,
  Bell,
  CheckCircle2,
  Cloud,
  Database,
  Droplets,
  FlaskConical,
  GitFork,
  Radio,
  Waves,
  Wind,
} from 'lucide-react';
import {
  ComposedChart,
  Line,
  XAxis,
  YAxis,
  CartesianGrid,
  Tooltip,
  ResponsiveContainer,
  ReferenceLine,
} from 'recharts';

const THRESHOLDS = {
  phMin: 6.5,
  phMax: 8.5,
  turbidityMinAdc: 1800,
  tdsMax: 500,          
  gasMax: 50,           
  tankWarning: 80,       
  tankHeightCm: 6.0,     
};

const DEFAULT_TRIGGERS = {
  ph: false,        
  turbidity: false, 
  tds: true,        
};

const SERVO_ANGLES = {
  tankClosed: 0,    
  tankOpen: 60,     
  canalClosed: 180,  
  canalOpen: 120,   
};


const ENV = typeof import.meta !== 'undefined' && import.meta.env ? import.meta.env : {};
const FIREBASE_DB_URL = (
  ENV.VITE_FIREBASE_DATABASE_URL ||
  ENV.REACT_APP_FIREBASE_DATABASE_URL ||
  'https://smart-sewer-management-default-rtdb.firebaseio.com'
).replace(/\/$/, '');
const FIREBASE_PROJECT_ID =
  ENV.VITE_FIREBASE_PROJECT_ID ||
  ENV.REACT_APP_FIREBASE_PROJECT_ID ||
  'smart-sewer-management';
const FIREBASE_DB_SECRET =
  ENV.VITE_FIREBASE_DATABASE_SECRET ||
  ENV.REACT_APP_FIREBASE_DATABASE_SECRET ||
  '';
const FIREBASE_API_KEY =
  ENV.VITE_FIREBASE_API_KEY ||
  ENV.REACT_APP_FIREBASE_API_KEY ||
  '';
const FIREBASE_EMAIL =
  ENV.VITE_FIREBASE_EMAIL ||
  ENV.REACT_APP_FIREBASE_EMAIL ||
  '';
const FIREBASE_PASSWORD =
  ENV.VITE_FIREBASE_PASSWORD ||
  ENV.REACT_APP_FIREBASE_PASSWORD ||
  '';

const FIRESTORE_BASE_URL = `https://firestore.googleapis.com/v1/projects/${FIREBASE_PROJECT_ID}/databases/(default)/documents`;

const INITIAL_SYSTEM_STATE = {
  lastUpdated: '--:--:--',
  hasLivePacket: false,
  triggers: { ...DEFAULT_TRIGGERS },
  telemetry: {
    ph: 7.0,
    turbidity: 2200,
    tds: 0,
    tankLevel: 0,
    levelCm: 0,
    gasPpm: null,
  },
  gate: {
    divertToTank: false,
    tankServoAngle: SERVO_ANGLES.tankClosed,  // 0° (CLOSED)
    canalServoAngle: SERVO_ANGLES.canalOpen,  // 120° (OPEN)
    reason: 'Waiting for live ESP32 telemetry...',
  },
  history: [],
};

function toFirestoreFields(obj) {
  const fields = {};
  Object.entries(obj).forEach(([key, value]) => {
    if (value === null || value === undefined) return;
    if (typeof value === 'boolean') {
      fields[key] = { booleanValue: value };
    } else if (typeof value === 'number' && Number.isFinite(value)) {
      fields[key] = Number.isInteger(value)
        ? { integerValue: String(value) }
        : { doubleValue: value };
    } else {
      fields[key] = { stringValue: String(value) };
    }
  });
  return { fields };
}

function fromFirestoreDoc(doc) {
  const f = doc?.fields || {};
  const parsed = { id: doc?.name ? doc.name.split('/').pop() : `DOC-${Date.now()}` };
  Object.entries(f).forEach(([key, val]) => {
    if ('stringValue' in val) parsed[key] = val.stringValue;
    else if ('doubleValue' in val) parsed[key] = Number(val.doubleValue);
    else if ('integerValue' in val) parsed[key] = Number(val.integerValue);
    else if ('booleanValue' in val) parsed[key] = Boolean(val.booleanValue);
  });
  return parsed;
}

function parseOptionalNumber(value) {
  if (value === null || value === undefined || value === '') return Number.NaN;
  return Number(value);
}

export default function App() {
  const [system, setSystem] = useState(INITIAL_SYSTEM_STATE);
  const [logs, setLogs] = useState([]);
  const [alerts, setAlerts] = useState([]);
  const [connectionStatus, setConnectionStatus] = useState('Connecting to Firebase RTDB...');
  const [firestoreStatus, setFirestoreStatus] = useState('Syncing Firestore...');

  const authCacheRef = useRef({ idToken: '', expiresAt: 0 });
  const lastPacketTsRef = useRef(0);
  const lastFirestoreHistoryMsRef = useRef(0);
  const lastAlertSignatureRef = useRef({ sig: '', timeMs: 0 });
  const firestoreLoadedRef = useRef(false);

  const getFirebaseIdToken = useCallback(async () => {
    if (!FIREBASE_API_KEY || !FIREBASE_EMAIL || !FIREBASE_PASSWORD) {
      return '';
    }
    if (authCacheRef.current.idToken && Date.now() < authCacheRef.current.expiresAt) {
      return authCacheRef.current.idToken;
    }

    const authRes = await fetch(
      `https://identitytoolkit.googleapis.com/v1/accounts:signInWithPassword?key=${encodeURIComponent(
        FIREBASE_API_KEY
      )}`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          email: FIREBASE_EMAIL,
          password: FIREBASE_PASSWORD,
          returnSecureToken: true,
        }),
      }
    );

    if (!authRes.ok) {
      throw new Error('Firebase Auth failed. Check VITE_FIREBASE_API_KEY / EMAIL / PASSWORD in .env');
    }

    const authData = await authRes.json();
    authCacheRef.current = {
      idToken: authData.idToken,
      expiresAt: Date.now() + (Number(authData.expiresIn || 3600) - 120) * 1000,
    };
    return authData.idToken;
  }, []);

  const evaluateRouting = useCallback(
    (
      telemetry,
      espGateOpen = null,
      espAngles = {},
      activeTriggers = DEFAULT_TRIGGERS,
      waterFlowState = null
    ) => {
      const issues = [];

      if (activeTriggers.ph) {
        if (telemetry.ph < THRESHOLDS.phMin) issues.push(`Low pH (${telemetry.ph.toFixed(2)})`);
        if (telemetry.ph > THRESHOLDS.phMax) issues.push(`High pH (${telemetry.ph.toFixed(2)})`);
      }

      if (activeTriggers.turbidity && telemetry.turbidity <= THRESHOLDS.turbidityMinAdc) {
        issues.push(
          `Cloudy Turbidity (${Math.round(telemetry.turbidity)} ADC ≤ ${THRESHOLDS.turbidityMinAdc})`
        );
      }

      if (activeTriggers.tds && telemetry.tds > THRESHOLDS.tdsMax) {
        issues.push(`High TDS (${Math.round(telemetry.tds)} ppm > ${THRESHOLDS.tdsMax})`);
      }

      const divert = espGateOpen !== null ? Boolean(espGateOpen) : issues.length > 0;

      const tankServoAngle = Number.isFinite(espAngles.tankServoAngle)
        ? espAngles.tankServoAngle
        : divert
        ? SERVO_ANGLES.tankOpen
        : SERVO_ANGLES.tankClosed;

      const canalServoAngle = Number.isFinite(espAngles.canalServoAngle)
        ? espAngles.canalServoAngle
        : divert
        ? SERVO_ANGLES.canalClosed
        : SERVO_ANGLES.canalOpen;

      const bypassedList = [];
      if (!activeTriggers.ph) bypassedList.push('pH');
      if (!activeTriggers.turbidity) bypassedList.push('Turbidity');
      if (!activeTriggers.tds) bypassedList.push('TDS');

      const safeSummary =
        bypassedList.length > 0
          ? `Active sensors safe (TDS ≤ ${THRESHOLDS.tdsMax} ppm · ${bypassedList.join(' & ')} bypassed)`
          : 'All parameters within canal-safe limits';

      return {
        divertToTank: divert,
        tankServoAngle,
        canalServoAngle,
        issues,
        reason: divert
          ? issues.length > 0
            ? issues.join(' · ')
            : waterFlowState === 'DRY_OR_RESIDUAL'
            ? 'Holding Tank OPEN — Draining leftover sewer water (waiting for clean water)'
            : 'Unsafe water detected — Holding Tank gate open'
          : safeSummary,
      };
    },
    []
  );

  const loadFirestoreRecords = useCallback(async (idToken) => {
    if (firestoreLoadedRef.current) return;
    try {
      const headers = idToken ? { Authorization: `Bearer ${idToken}` } : {};

      const histRes = await fetch(
        `${FIRESTORE_BASE_URL}/telemetry_history?orderBy=createdAtMs%20desc&pageSize=25`,
        { headers }
      );
      if (histRes.ok) {
        const histJson = await histRes.json();
        const docs = (histJson.documents || []).map(fromFirestoreDoc);
        if (docs.length > 0) {
          const orderedForChart = [...docs]
            .reverse()
            .slice(-15)
            .map((d) => ({
              time: (d.time || '--:--').slice(0, 5),
              ph: Number((d.ph ?? 7).toFixed(2)),
              turbidity: Math.round(d.turbidity ?? 2200),
              tds: Math.round(d.tds ?? 0),
            }));

          const loadedLogs = docs.map((d) => ({
            id: d.id,
            time: d.time || '--:--:--',
            readings:
              d.readings ||
              `TDS ${Math.round(d.tds ?? 0)} ppm · pH ${Number(d.ph ?? 0).toFixed(
                2
              )} · Turbidity ${Math.round(d.turbidity ?? 0)} ADC · Tank ${Math.round(
                d.tankLevel ?? 0
              )}%`,
            trigger: d.reason || 'Recorded in Firestore',
            action:
              d.action ||
              (d.divertToTank
                ? 'Tank Gate OPEN (60°) · Canal CLOSED (180°)'
                : 'Canal Gate OPEN (120°) · Tank CLOSED (0°)'),
            divertToTank: Boolean(d.divertToTank),
          }));

          setSystem((prev) => ({
            ...prev,
            history: prev.history.length > 0 ? prev.history : orderedForChart,
          }));
          setLogs((prev) => (prev.length > 0 ? prev : loadedLogs));
        }
      }

      const alertRes = await fetch(
        `${FIRESTORE_BASE_URL}/alerts?orderBy=createdAtMs%20desc&pageSize=15`,
        { headers }
      );
      if (alertRes.ok) {
        const alertJson = await alertRes.json();
        const loadedAlerts = (alertJson.documents || []).map(fromFirestoreDoc);
        setAlerts(loadedAlerts);
      }

      firestoreLoadedRef.current = true;
      setFirestoreStatus('Firestore Synced');
    } catch {
      setFirestoreStatus('Firestore Offline (Check Rules)');
    }
  }, []);

  const persistToFirestore = useCallback(async (idToken, payload) => {
    const headers = {
      'Content-Type': 'application/json',
      ...(idToken ? { Authorization: `Bearer ${idToken}` } : {}),
    };
    const nowMs = Date.now();

    try {
      if (nowMs - lastFirestoreHistoryMsRef.current >= 10000) {
        lastFirestoreHistoryMsRef.current = nowMs;
        const historyDoc = {
          createdAtMs: nowMs,
          time: payload.fullTime,
          ph: Number(payload.telemetry.ph.toFixed(2)),
          turbidity: Math.round(payload.telemetry.turbidity),
          tds: Math.round(payload.telemetry.tds),
          tankLevel: Math.round(payload.telemetry.tankLevel),
          divertToTank: payload.gate.divertToTank,
          tankServoAngle: payload.gate.tankServoAngle,
          canalServoAngle: payload.gate.canalServoAngle,
          reason: payload.gate.reason,
          action: payload.actionText,
          readings: payload.readingsSummary,
        };

        const res = await fetch(`${FIRESTORE_BASE_URL}/telemetry_history`, {
          method: 'POST',
          headers,
          body: JSON.stringify(toFirestoreFields(historyDoc)),
        });

        if (res.ok) {
          setFirestoreStatus('Firestore Synced');
        } else {
          setFirestoreStatus(`Firestore Error (HTTP ${res.status})`);
        }
      }

      const alertReasons = [];
      if (payload.gate.divertToTank) alertReasons.push(`Diversion Active: ${payload.gate.reason}`);
      if (payload.telemetry.tankLevel >= THRESHOLDS.tankWarning) {
        alertReasons.push(`Holding Tank High (${Math.round(payload.telemetry.tankLevel)}%)`);
      }

      if (alertReasons.length > 0) {
        const signature = alertReasons.join(' | ');
        const isDuplicate =
          lastAlertSignatureRef.current.sig === signature &&
          nowMs - lastAlertSignatureRef.current.timeMs < 30000;

        if (!isDuplicate) {
          lastAlertSignatureRef.current = { sig: signature, timeMs: nowMs };
          const severity =
            payload.telemetry.tankLevel >= 95 || payload.gate.divertToTank ? 'CRITICAL' : 'WARNING';

          const alertDoc = {
            createdAtMs: nowMs,
            time: payload.fullTime,
            severity,
            title: payload.gate.divertToTank
              ? 'Unsafe Water Diverted to Holding Tank'
              : 'Holding Tank Near Capacity',
            message: signature,
            readings: payload.readingsSummary,
            tankServoAngle: payload.gate.tankServoAngle,
            canalServoAngle: payload.gate.canalServoAngle,
          };

          const alertRes = await fetch(`${FIRESTORE_BASE_URL}/alerts`, {
            method: 'POST',
            headers,
            body: JSON.stringify(toFirestoreFields(alertDoc)),
          });

          if (alertRes.ok) {
            const saved = await alertRes.json();
            setAlerts((prev) => [fromFirestoreDoc(saved), ...prev].slice(0, 20));
          } else {
            setAlerts((prev) => [{ id: `LOCAL-${nowMs}`, ...alertDoc }, ...prev].slice(0, 20));
          }
        }
      }
    } catch {
      setFirestoreStatus('Firestore Write Failed');
    }
  }, []);

  useEffect(() => {
    let isCancelled = false;

    const fetchLiveTelemetry = async () => {
      try {
        const idToken = await getFirebaseIdToken();

        if (!firestoreLoadedRef.current) {
          loadFirestoreRecords(idToken);
        }

        const authQuery = FIREBASE_DB_SECRET
          ? `?auth=${encodeURIComponent(FIREBASE_DB_SECRET)}`
          : idToken
          ? `?auth=${encodeURIComponent(idToken)}`
          : '';

        const response = await fetch(`${FIREBASE_DB_URL}/live.json${authQuery}`);
        if (!response.ok) {
          throw new Error(`RTDB HTTP ${response.status}`);
        }

        const liveData = await response.json();
        if (isCancelled) return;

        const reading = liveData?.reading;
        const tank = liveData?.tank;
        const valve = liveData?.valve;

        if (!reading) {
          setConnectionStatus('Connected to Firebase — waiting for ESP32 data at /live/reading');
          return;
        }

        setConnectionStatus('');

        const packetTs = Number(reading.ts ?? 0);
        if (packetTs > 0 && packetTs === lastPacketTsRef.current) {
          return;
        }
        lastPacketTsRef.current = packetTs;

        const activeTriggers = {
          ph:
            typeof reading.phTriggerEnabled === 'boolean'
              ? reading.phTriggerEnabled
              : DEFAULT_TRIGGERS.ph,
          turbidity:
            typeof reading.turbidityTriggerEnabled === 'boolean'
              ? reading.turbidityTriggerEnabled
              : DEFAULT_TRIGGERS.turbidity,
          tds:
            typeof reading.tdsTriggerEnabled === 'boolean'
              ? reading.tdsTriggerEnabled
              : DEFAULT_TRIGGERS.tds,
        };

        const phVal = Number(reading.ph ?? 7.0);
        const turbidityVal = Number(reading.turbidityADC ?? reading.turbidity ?? 2200);
        const tdsVal = Number(reading.tds ?? reading.tds_ppm ?? 0);
        const tankDepthCm = Number(tank?.heightCm ?? reading.tankHeightCm ?? THRESHOLDS.tankHeightCm);
        const levelCm = Number(tank?.levelCm ?? reading.levelCm ?? 0);
        const rawTankPct = Number(
          tank?.levelPct ??
            reading.levelPct ??
            (tankDepthCm > 0 ? (levelCm / tankDepthCm) * 100 : 0)
        );
        const tankPct = Number(Math.min(100, Math.max(0, rawTankPct)).toFixed(1));
        const gasPpm =
          reading.gasPpm !== undefined && reading.gasPpm !== null
            ? Number(reading.gasPpm)
            : null;

        const espGateOpen =
          typeof reading.gateOpen === 'boolean'
            ? reading.gateOpen
            : valve?.commanded === 'tank';

        const espTankAngle = parseOptionalNumber(
          reading.holdingTankServoAngle ??
            reading.sewerServoAngle ??
            valve?.holdingTankServoAngle ??
            valve?.sewerServoAngle
        );
        const espCanalAngle = parseOptionalNumber(
          reading.canalServoAngle ?? valve?.canalServoAngle
        );
        const waterFlowState = reading.waterFlowState || null;

        const fullTime = new Date().toTimeString().split(' ')[0];
        const shortTime = fullTime.slice(0, 5);

        const nextTelemetry = {
          ph: phVal,
          turbidity: turbidityVal,
          tds: tdsVal,
          tankLevel: tankPct,
          levelCm,
          gasPpm,
        };

        const gate = evaluateRouting(
          nextTelemetry,
          espGateOpen,
          {
            tankServoAngle: espTankAngle,
            canalServoAngle: espCanalAngle,
          },
          activeTriggers,
          waterFlowState
        );

        const actionText = gate.divertToTank
          ? `Tank Gate OPEN (${gate.tankServoAngle}°) · Canal CLOSED (${gate.canalServoAngle}°)`
          : `Canal Gate OPEN (${gate.canalServoAngle}°) · Tank CLOSED (${gate.tankServoAngle}°)`;

        const readingsSummary = `TDS ${Math.round(tdsVal)} ppm · pH ${phVal.toFixed(
          2
        )} · Turbidity ${Math.round(turbidityVal)} ADC · Tank ${tankPct}%`;

        setSystem((current) => ({
          lastUpdated: fullTime,
          hasLivePacket: true,
          triggers: activeTriggers,
          telemetry: nextTelemetry,
          gate,
          history: [
            ...current.history.slice(-14),
            {
              time: shortTime,
              ph: Number(phVal.toFixed(2)),
              turbidity: Math.round(turbidityVal),
              tds: Math.round(tdsVal),
            },
          ],
        }));

        setLogs((existing) =>
          [
            {
              id: `EVT-${Date.now().toString().slice(-5)}`,
              time: fullTime,
              readings: readingsSummary,
              trigger: gate.reason,
              action: actionText,
              divertToTank: gate.divertToTank,
            },
            ...existing,
          ].slice(0, 50)
        );

        persistToFirestore(idToken, {
          fullTime,
          telemetry: nextTelemetry,
          gate,
          actionText,
          readingsSummary,
        });
      } catch (err) {
        if (isCancelled) return;
        setConnectionStatus(
          err?.message || 'Unable to reach Firebase RTDB. Check .env credentials & database rules.'
        );
      }
    };

    fetchLiveTelemetry();
    const interval = setInterval(fetchLiveTelemetry, 1000);
    return () => {
      isCancelled = true;
      clearInterval(interval);
    };
  }, [evaluateRouting, getFirebaseIdToken, loadFirestoreRecords, persistToFirestore]);

  const { telemetry, gate, history, lastUpdated, hasLivePacket, triggers } = system;
  const isDiverting = gate.divertToTank;
  const isTankHigh = telemetry.tankLevel >= THRESHOLDS.tankWarning;

  const isPhOutOfRange =
    telemetry.ph < THRESHOLDS.phMin || telemetry.ph > THRESHOLDS.phMax;
  const isTurbidityCloudy = telemetry.turbidity <= THRESHOLDS.turbidityMinAdc;
  const isTdsHigh = telemetry.tds > THRESHOLDS.tdsMax;

  const sensorCards = [
    {
      label: 'TDS Conductivity',
      icon: Droplets,
      value: Math.round(telemetry.tds),
      unit: 'ppm',
      bypassed: !triggers.tds,
      status: !triggers.tds ? 'Bypassed' : isTdsHigh ? 'High' : 'Normal',
      alert: triggers.tds && isTdsHigh,
      threshold: triggers.tds
        ? `Active Trigger · ≤ ${THRESHOLDS.tdsMax} ppm`
        : `Trigger Paused · ≤ ${THRESHOLDS.tdsMax} ppm`,
    },
    {
      label: 'pH Level',
      icon: FlaskConical,
      value: telemetry.ph.toFixed(2),
      unit: 'pH',
      bypassed: !triggers.ph,
      status: !triggers.ph ? 'Bypassed' : isPhOutOfRange ? 'Out of Range' : 'Normal',
      alert: triggers.ph && isPhOutOfRange,
      threshold: triggers.ph
        ? 'Safe Window: 6.5 – 8.5'
        : 'Trigger Bypassed · Window: 6.5 – 8.5',
    },
    {
      label: 'Turbidity',
      icon: Waves,
      value: Math.round(telemetry.turbidity),
      unit: 'ADC',
      bypassed: !triggers.turbidity,
      status: !triggers.turbidity ? 'Bypassed' : isTurbidityCloudy ? 'Cloudy' : 'Normal',
      alert: triggers.turbidity && isTurbidityCloudy,
      threshold: triggers.turbidity
        ? `Safe Threshold: > ${THRESHOLDS.turbidityMinAdc} ADC`
        : `Trigger Bypassed · > ${THRESHOLDS.turbidityMinAdc} ADC`,
    },
    {
      label: 'Gas (CH₄ / H₂S)',
      icon: Wind,
      value: telemetry.gasPpm !== null ? telemetry.gasPpm : 'N/A',
      unit: telemetry.gasPpm !== null ? 'ppm' : '',
      bypassed: telemetry.gasPpm === null,
      status:
        telemetry.gasPpm === null
          ? 'Optional'
          : telemetry.gasPpm > THRESHOLDS.gasMax
          ? 'High'
          : 'Normal',
      alert: telemetry.gasPpm !== null && telemetry.gasPpm > THRESHOLDS.gasMax,
      threshold: `Threshold: ≤ ${THRESHOLDS.gasMax} ppm`,
    },
  ];

  const activeTriggerNames = [
    triggers.tds && 'TDS',
    triggers.ph && 'pH',
    triggers.turbidity && 'Turbidity',
  ].filter(Boolean);

  return (
    <div
      className="w-full min-h-screen bg-[#F8FAFC] text-[#0F172A]"
      style={{ fontFamily: "'Plus Jakarta Sans', 'Inter', system-ui, sans-serif" }}
    >
      {/* Top Header Bar */}
      <header className="w-full bg-white border-b border-[#E2E8F0] px-6 py-3.5">
        <div className="w-full flex flex-wrap items-center justify-between gap-4">
          <div className="flex items-center gap-3">
            <div className="w-10 h-10 rounded-lg bg-[#2563EB] text-white flex items-center justify-center shrink-0">
              <GitFork className="w-5 h-5 rotate-180" />
            </div>
            <div>
              <div className="flex items-center gap-2.5 flex-wrap">
                <h1 className="text-lg font-bold tracking-tight text-[#0F172A]">
                  Smart Sewer Triage Monitor
                </h1>
                <span className="px-2.5 py-0.5 rounded-full text-xs font-semibold bg-slate-100 text-slate-700 border border-[#E2E8F0]">
                  Active Trigger: {activeTriggerNames.join(' + ') || 'None'}
                </span>
              </div>
              <p className="text-xs text-slate-500 mt-0.5 tabular-nums">
                Main Sewer Y-Junction · Last Updated: {lastUpdated}
              </p>
            </div>
          </div>

          {/* Live Telemetry & Firestore Status Badges */}
          <div className="flex flex-wrap items-center gap-2">
            <span className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-semibold bg-slate-50 text-slate-700 border border-[#E2E8F0]">
              <Database className="w-3.5 h-3.5 text-[#2563EB]" />
              <span>{firestoreStatus}</span>
            </span>

            <span
              className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-semibold border ${
                hasLivePacket
                  ? 'bg-emerald-50 text-emerald-800 border-emerald-200'
                  : 'bg-blue-50 text-blue-800 border-blue-200'
              }`}
            >
              <Radio
                className={`w-3.5 h-3.5 ${
                  hasLivePacket ? 'animate-pulse text-emerald-600' : 'text-blue-600'
                }`}
              />
              <span>{hasLivePacket ? 'Live Firebase RTDB' : 'Waiting for ESP32'}</span>
            </span>
          </div>
        </div>
      </header>

      {/* Connection Status Banner (Shown only when connecting or on error) */}
      {connectionStatus && (
        <div className="w-full bg-blue-50 border-b border-blue-200 px-6 py-2 text-xs text-blue-900 flex items-center justify-between gap-3">
          <span className="flex items-center gap-2">
            <Cloud className="w-3.5 h-3.5 text-blue-600 shrink-0" />
            <span>{connectionStatus}</span>
          </span>
          <span className="font-mono text-[11px] text-blue-700 shrink-0">/live.json</span>
        </div>
      )}

      {/* Main Dashboard Content */}
      <main className="w-full px-6 py-5 space-y-5">
        {/* Top Row: Y-Junction Actuator (5 cols) + 4 Sensor Cards (4 cols) + Tank Monitor (3 cols) */}
        <div className="grid grid-cols-1 xl:grid-cols-12 gap-5 items-stretch">
          {/* Card 1: Y-Junction Dual-Servo Actuator */}
          <section className="xl:col-span-5 bg-white rounded-xl border border-[#E2E8F0] p-5 flex flex-col justify-between">
            <div>
              <div className="flex items-center justify-between gap-2 pb-3 border-b border-slate-100">
                <div>
                  <span className="text-xs font-semibold uppercase tracking-wider text-slate-400">
                    Y-Junction Dual-Servo Actuator
                  </span>
                  <h2 className="text-lg font-bold text-[#0F172A] mt-0.5 flex items-center gap-2">
                    <CheckCircle2
                      className={`w-5 h-5 shrink-0 ${
                        isDiverting ? 'text-[#65A30D]' : 'text-[#2563EB]'
                      }`}
                    />
                    <span>
                      {isDiverting ? 'Diverting to Holding Tank' : 'Flowing to Canal'}
                    </span>
                  </h2>
                </div>
                <span
                  className={`px-2.5 py-1 rounded-md text-xs font-bold border ${
                    isDiverting
                      ? 'bg-[#B9FF00] text-[#0F172A] border-[#9FE000]'
                      : 'bg-[#EFF6FF] text-[#1D4ED8] border-blue-200'
                  }`}
                >
                  {isDiverting ? 'Tank Route Active' : 'Canal Route Active'}
                </span>
              </div>

              {/* Y-Junction Diagram + Dual Servo Angle Readouts */}
              <div className="grid grid-cols-1 sm:grid-cols-12 gap-4 items-center my-4">
                <div className="sm:col-span-5 bg-slate-50 rounded-lg border border-[#E2E8F0] p-3 flex items-center justify-center">
                  <svg
                    viewBox="0 0 210 130"
                    className="w-full max-w-[190px] h-auto"
                    aria-label="Y-Junction Dual-Servo Schematic"
                  >
                    <path
                      d="M 12 65 L 82 65"
                      stroke="#475569"
                      strokeWidth="14"
                      strokeLinecap="round"
                    />
                    <path
                      d="M 82 65 L 180 24"
                      stroke={isDiverting ? '#B9FF00' : '#CBD5E1'}
                      strokeWidth="12"
                      strokeLinecap="round"
                    />
                    <path
                      d="M 82 65 L 180 106"
                      stroke={!isDiverting ? '#2563EB' : '#CBD5E1'}
                      strokeWidth="12"
                      strokeLinecap="round"
                    />
                    <circle
                      cx="116"
                      cy="51"
                      r="6"
                      fill={isDiverting ? '#B9FF00' : '#FFFFFF'}
                      stroke="#334155"
                      strokeWidth="2"
                    />
                    <circle
                      cx="116"
                      cy="79"
                      r="6"
                      fill={!isDiverting ? '#2563EB' : '#FFFFFF'}
                      stroke="#334155"
                      strokeWidth="2"
                    />
                    <text x="12" y="48" fontSize="10" fontWeight="700" fill="#475569">
                      INLET
                    </text>
                    <text x="148" y="14" fontSize="10" fontWeight="700" fill="#334155">
                      TANK
                    </text>
                    <text x="144" y="124" fontSize="10" fontWeight="700" fill="#334155">
                      CANAL
                    </text>
                  </svg>
                </div>

                {/* Holding Tank Motor (0° CLOSED / 60° OPEN) & Canal Motor (180° CLOSED / 120° OPEN) */}
                <div className="sm:col-span-7 space-y-2.5">
                  <div
                    className={`p-3 rounded-lg border flex items-center justify-between transition-colors ${
                      isDiverting
                        ? 'bg-[#B9FF00]/20 border-[#9FE000]'
                        : 'bg-slate-50 border-[#E2E8F0]'
                    }`}
                  >
                    <div>
                      <div className="text-xs font-bold text-[#0F172A]">
                        Holding Tank Motor (GPIO 25)
                      </div>
                      <div className="text-xs text-slate-600 tabular-nums">
                        Angle: {gate.tankServoAngle}°{' '}
                        <span className="text-slate-400">(0° Closed · 60° Open)</span>
                      </div>
                    </div>
                    <span
                      className={`px-2.5 py-1 rounded-md text-xs font-bold border ${
                        isDiverting
                          ? 'bg-[#B9FF00] text-[#0F172A] border-[#9FE000]'
                          : 'bg-white text-slate-500 border-[#E2E8F0]'
                      }`}
                    >
                      {isDiverting ? 'OPEN' : 'CLOSED'}
                    </span>
                  </div>

                  <div
                    className={`p-3 rounded-lg border flex items-center justify-between transition-colors ${
                      !isDiverting
                        ? 'bg-[#EFF6FF] border-blue-200'
                        : 'bg-slate-50 border-[#E2E8F0]'
                    }`}
                  >
                    <div>
                      <div className="text-xs font-bold text-[#0F172A]">
                        Canal Motor (GPIO 33)
                      </div>
                      <div className="text-xs text-slate-500 tabular-nums">
                        Angle: {gate.canalServoAngle}°{' '}
                        <span className="text-slate-400">(120° Open · 180° Closed)</span>
                      </div>
                    </div>
                    <span
                      className={`px-2.5 py-1 rounded-md text-xs font-bold ${
                        !isDiverting
                          ? 'bg-[#2563EB] text-white'
                          : 'bg-white text-slate-500 border border-[#E2E8F0]'
                      }`}
                    >
                      {!isDiverting ? 'OPEN' : 'CLOSED'}
                    </span>
                  </div>
                </div>
              </div>
            </div>

            <div className="px-3.5 py-2.5 rounded-lg bg-slate-50 border border-[#E2E8F0] text-xs text-slate-600 flex items-center justify-between gap-2">
              <span className="truncate">
                <strong className="text-[#0F172A]">Decision Basis:</strong> {gate.reason}
              </span>
              <span className="text-slate-400 tabular-nums shrink-0">{lastUpdated}</span>
            </div>
          </section>

          {/* Card 2: Real-Time Water & Gas Sensor Telemetry */}
          <section className="xl:col-span-4 bg-white rounded-xl border border-[#E2E8F0] p-5 flex flex-col justify-between">
            <div className="flex items-center justify-between pb-3 border-b border-slate-100">
              <span className="text-xs font-semibold uppercase tracking-wider text-slate-400">
                In-Stream Sensor Telemetry
              </span>
              <span className="text-xs text-slate-400">ESP32 ADC1</span>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 my-3 flex-1">
              {sensorCards.map((sensor) => {
                const Icon = sensor.icon;
                return (
                  <div
                    key={sensor.label}
                    className={`p-3.5 rounded-lg border flex flex-col justify-between ${
                      sensor.alert
                        ? 'bg-amber-50/70 border-amber-300'
                        : sensor.bypassed
                        ? 'bg-slate-50/70 border-dashed border-slate-300'
                        : 'bg-slate-50 border-[#E2E8F0]'
                    }`}
                  >
                    <div className="flex items-center justify-between gap-1">
                      <span className="text-xs font-semibold text-slate-500 flex items-center gap-1.5">
                        <Icon
                          className={`w-3.5 h-3.5 ${
                            sensor.bypassed ? 'text-slate-400' : 'text-[#2563EB]'
                          }`}
                        />
                        {sensor.label}
                      </span>
                      <span
                        className={`text-[11px] font-semibold px-2 py-0.5 rounded border ${
                          sensor.alert
                            ? 'bg-amber-100 border-amber-300 text-amber-900'
                            : sensor.bypassed
                            ? 'bg-slate-100 border-slate-200 text-slate-500'
                            : 'bg-white border-[#E2E8F0] text-slate-700'
                        }`}
                      >
                        {sensor.status}
                      </span>
                    </div>
                    <div className="my-2 tabular-nums">
                      <span
                        className={`text-2xl font-bold ${
                          sensor.bypassed ? 'text-slate-500' : 'text-[#0F172A]'
                        }`}
                      >
                        {sensor.value}
                      </span>
                      {sensor.unit && (
                        <span className="text-xs text-slate-500 ml-1">{sensor.unit}</span>
                      )}
                    </div>
                    <div className="text-[11px] text-slate-500">{sensor.threshold}</div>
                  </div>
                );
              })}
            </div>

            <div className="pt-2.5 border-t border-slate-100 flex items-center justify-between text-xs text-slate-500">
              <span>Control: Autonomous Edge Triage</span>
              <span className="font-semibold text-slate-700">Firebase Synced</span>
            </div>
          </section>

          {/* Card 3: Calibrated Ultrasonic Holding Tank Monitor */}
          <section className="xl:col-span-3 bg-white rounded-xl border border-[#E2E8F0] p-5 flex flex-col justify-between">
            <div className="flex items-center justify-between pb-3 border-b border-slate-100">
              <div>
                <span className="text-xs font-semibold uppercase tracking-wider text-slate-400">
                  Holding Tank (HC-SR04)
                </span>
                <h3 className="text-sm font-bold text-[#0F172A] mt-0.5">Tank Level Monitor</h3>
              </div>
              <span
                className={`px-2.5 py-0.5 rounded-md text-xs font-semibold border ${
                  isTankHigh
                    ? 'bg-amber-100 text-amber-900 border-amber-300'
                    : 'bg-slate-100 text-slate-700 border-[#E2E8F0]'
                }`}
              >
                {isTankHigh ? 'Near Capacity' : 'Normal'}
              </span>
            </div>

            <div className="my-3 flex items-center justify-center gap-5 flex-1">
              <div className="flex flex-col items-center">
                <div className="w-14 h-2.5 bg-slate-200 border border-slate-300 rounded-t-sm" />
                <div className="relative w-24 h-44 bg-slate-50 border-2 border-slate-300 rounded-b-lg overflow-hidden flex flex-col justify-end">
                  <div
                    className="absolute left-0 right-0 border-t border-dashed border-slate-500 z-20 flex justify-end pr-1"
                    style={{ bottom: '80%' }}
                  >
                    <span className="text-[9px] font-semibold text-slate-600 -mt-3.5 bg-white/90 px-1 rounded">
                      80%
                    </span>
                  </div>
                  <div
                    className="w-full bg-[#B9FF00] border-t-2 border-[#A3E600] transition-all duration-500"
                    style={{ height: `${Math.min(100, Math.max(0, telemetry.tankLevel))}%` }}
                  />
                  <div className="absolute inset-0 flex items-center justify-center z-30 pointer-events-none">
                    <span className="px-2.5 py-1 rounded-md bg-white/95 border border-[#E2E8F0] text-sm font-bold text-[#0F172A] tabular-nums shadow-xs">
                      {telemetry.tankLevel}%
                    </span>
                  </div>
                </div>
              </div>

              <div className="space-y-3">
                <div>
                  <div className="text-[11px] font-medium text-slate-500">Water Depth</div>
                  <div className="text-lg font-bold text-[#0F172A] tabular-nums">
                    {telemetry.levelCm.toFixed(2)} cm
                  </div>
                  <div className="text-[11px] text-slate-400">
                    Max Depth: {THRESHOLDS.tankHeightCm.toFixed(1)} cm
                  </div>
                </div>

                <div>
                  <div className="text-[11px] font-medium text-slate-500">Remaining Headspace</div>
                  <div className="text-sm font-semibold text-slate-700 tabular-nums">
                    {Math.max(0, 100 - telemetry.tankLevel)}% (
                    {Math.max(0, THRESHOLDS.tankHeightCm - telemetry.levelCm).toFixed(2)} cm)
                  </div>
                </div>

                <div className="p-2.5 rounded-lg bg-slate-50 border border-[#E2E8F0]">
                  <div className="text-[10px] font-semibold uppercase text-slate-400">
                    Last Updated
                  </div>
                  <div className="text-xs font-bold text-[#0F172A] tabular-nums mt-0.5">
                    {lastUpdated}
                  </div>
                </div>
              </div>
            </div>

            <div className="pt-2.5 border-t border-slate-100 flex items-center justify-between text-xs text-slate-500">
              <span>Tank Depth: {THRESHOLDS.tankHeightCm.toFixed(1)} cm · Live</span>
              <span className="font-semibold text-slate-700">
                {isTankHigh ? 'Dispatch Disposal Truck' : 'Storage Available'}
              </span>
            </div>
          </section>
        </div>

        {/* Middle Row: Real-Time Dual-Axis Water Quality Chart */}
        <section className="w-full bg-white rounded-xl border border-[#E2E8F0] p-5">
          <div className="flex flex-wrap items-center justify-between gap-3 pb-3 mb-4 border-b border-slate-100">
            <div>
              <span className="text-xs font-semibold uppercase tracking-wider text-slate-400">
                Firestore-Backed Telemetry Trends
              </span>
              <h3 className="text-base font-bold text-[#0F172A] mt-0.5">
                TDS (ppm), Turbidity (ADC) &amp; pH Level vs. Diversion Thresholds
              </h3>
            </div>
            <div className="flex flex-wrap items-center gap-4 text-xs font-semibold">
              <span className="inline-flex items-center gap-1.5 text-[#2563EB]">
                <span className="w-2.5 h-2.5 rounded-full bg-[#2563EB]" />
                TDS (ppm) {triggers.tds ? '· Active' : '· Bypassed'}
              </span>
              <span className="inline-flex items-center gap-1.5 text-[#0D9488]">
                <span className="w-2.5 h-2.5 rounded-full bg-[#0D9488]" />
                Turbidity (ADC) {triggers.turbidity ? '· Active' : '· Bypassed'}
              </span>
              <span className="inline-flex items-center gap-1.5 text-[#6366F1]">
                <span className="w-2.5 h-2.5 rounded-full bg-[#6366F1]" />
                pH (0–14) {triggers.ph ? '· Active' : '· Bypassed'}
              </span>
            </div>
          </div>

          <div className="h-64 w-full">
            {history.length === 0 ? (
              <div className="h-full flex items-center justify-center text-xs text-slate-400 bg-slate-50 rounded-lg border border-dashed border-[#E2E8F0]">
                Waiting for live ESP32 readings or Firestore history records...
              </div>
            ) : (
              <ResponsiveContainer width="100%" height="100%">
                <ComposedChart data={history} margin={{ top: 10, right: 20, left: 0, bottom: 0 }}>
                  <CartesianGrid strokeDasharray="3 3" stroke="#E2E8F0" />
                  <XAxis dataKey="time" tick={{ fontSize: 12, fill: '#64748B' }} stroke="#CBD5E1" />
                  <YAxis yAxisId="left" tick={{ fontSize: 12, fill: '#64748B' }} stroke="#CBD5E1" />
                  <YAxis
                    yAxisId="right"
                    orientation="right"
                    domain={[0, 14]}
                    tick={{ fontSize: 12, fill: '#6366F1' }}
                    stroke="#CBD5E1"
                  />
                  <Tooltip
                    contentStyle={{
                      backgroundColor: '#FFFFFF',
                      borderColor: '#E2E8F0',
                      borderRadius: '8px',
                      fontSize: '12px',
                    }}
                  />
                  <ReferenceLine
                    yAxisId="left"
                    y={THRESHOLDS.tdsMax}
                    stroke="#2563EB"
                    strokeDasharray="4 4"
                    label={{
                      value: `TDS Limit (${THRESHOLDS.tdsMax})`,
                      position: 'insideTopLeft',
                      fill: '#2563EB',
                      fontSize: 11,
                    }}
                  />
                  <ReferenceLine
                    yAxisId="left"
                    y={THRESHOLDS.turbidityMinAdc}
                    stroke="#0D9488"
                    strokeDasharray="4 4"
                    label={{
                      value: `Turbidity Min (${THRESHOLDS.turbidityMinAdc})`,
                      position: 'insideBottomLeft',
                      fill: '#0D9488',
                      fontSize: 11,
                    }}
                  />
                  <ReferenceLine
                    yAxisId="right"
                    y={THRESHOLDS.phMax}
                    stroke="#6366F1"
                    strokeDasharray="3 3"
                    label={{
                      value: 'pH Max (8.5)',
                      position: 'insideTopRight',
                      fill: '#6366F1',
                      fontSize: 11,
                    }}
                  />
                  <ReferenceLine
                    yAxisId="right"
                    y={THRESHOLDS.phMin}
                    stroke="#6366F1"
                    strokeDasharray="3 3"
                    label={{
                      value: 'pH Min (6.5)',
                      position: 'insideBottomRight',
                      fill: '#6366F1',
                      fontSize: 11,
                    }}
                  />
                  <Line
                    yAxisId="left"
                    type="monotone"
                    dataKey="tds"
                    name="TDS (ppm)"
                    stroke="#2563EB"
                    strokeWidth={2.5}
                    dot={{ r: 3 }}
                  />
                  <Line
                    yAxisId="left"
                    type="monotone"
                    dataKey="turbidity"
                    name="Turbidity (ADC)"
                    stroke="#0D9488"
                    strokeWidth={triggers.turbidity ? 2.5 : 1.5}
                    strokeOpacity={triggers.turbidity ? 1 : 0.45}
                    dot={{ r: triggers.turbidity ? 3 : 2 }}
                  />
                  <Line
                    yAxisId="right"
                    type="monotone"
                    dataKey="ph"
                    name="pH Level"
                    stroke="#6366F1"
                    strokeWidth={triggers.ph ? 2.5 : 1.5}
                    strokeOpacity={triggers.ph ? 1 : 0.45}
                    dot={{ r: triggers.ph ? 3 : 2 }}
                  />
                </ComposedChart>
              </ResponsiveContainer>
            )}
          </div>
        </section>

        {/* Bottom Row: Firestore Alerts Feed (4 cols) + Triage Event Log (8 cols) */}
        <div className="grid grid-cols-1 xl:grid-cols-12 gap-5 items-start">
          {/* Cloud Firestore Alerts Feed */}
          <section className="xl:col-span-4 bg-white rounded-xl border border-[#E2E8F0] overflow-hidden">
            <div className="px-5 py-3.5 border-b border-[#E2E8F0] flex items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <Bell className="w-4 h-4 text-amber-600" />
                <div>
                  <h3 className="text-sm font-bold text-[#0F172A]">Active Alerts</h3>
                  <p className="text-[11px] text-slate-500">Stored in Firestore `alerts`</p>
                </div>
              </div>
              <span className="px-2 py-0.5 rounded-full text-xs font-bold bg-amber-50 text-amber-800 border border-amber-200 tabular-nums">
                {alerts.length}
              </span>
            </div>

            <div className="max-h-[340px] overflow-y-auto divide-y divide-slate-100">
              {alerts.length === 0 ? (
                <div className="p-6 text-center text-xs text-slate-400">
                  No contamination or tank-capacity alerts recorded yet.
                </div>
              ) : (
                alerts.map((alert) => (
                  <div
                    key={alert.id}
                    className="p-4 hover:bg-slate-50/80 transition-colors space-y-1.5"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="inline-flex items-center gap-1.5 text-xs font-bold text-[#0F172A]">
                        <AlertTriangle className="w-3.5 h-3.5 text-amber-600 shrink-0" />
                        <span>{alert.title || 'System Alert'}</span>
                      </span>
                      <span className="text-[11px] font-mono text-slate-400 tabular-nums shrink-0">
                        {alert.time}
                      </span>
                    </div>
                    <p className="text-xs text-slate-600">{alert.message}</p>
                    {alert.readings && (
                      <p className="text-[11px] text-slate-400 tabular-nums">{alert.readings}</p>
                    )}
                  </div>
                ))
              )}
            </div>
          </section>

          {/* Recent Triage Event Log */}
          <section className="xl:col-span-8 bg-white rounded-xl border border-[#E2E8F0] overflow-hidden">
            <div className="px-5 py-3.5 border-b border-[#E2E8F0] flex flex-wrap items-center justify-between gap-2">
              <div>
                <h3 className="text-sm font-bold text-[#0F172A]">Recent Triage Event Log</h3>
                <p className="text-xs text-slate-500">
                  Live ESP32 routing log synced with Firebase RTDB &amp; Firestore
                  `telemetry_history`
                </p>
              </div>
              <span className="text-xs font-semibold text-slate-500 tabular-nums">
                Total Records: {logs.length}
              </span>
            </div>

            <div className="w-full max-h-[340px] overflow-y-auto overflow-x-auto">
              <table className="w-full text-left border-collapse text-xs">
                <thead className="sticky top-0 bg-slate-50 border-b border-[#E2E8F0] text-slate-500 uppercase tracking-wider">
                  <tr>
                    <th className="py-3 px-4">Timestamp</th>
                    <th className="py-3 px-4">Sensor Readings</th>
                    <th className="py-3 px-4">Decision Reason</th>
                    <th className="py-3 px-4">Gate Action Taken</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {logs.length === 0 ? (
                    <tr>
                      <td colSpan={4} className="py-8 text-center text-slate-400">
                        Waiting for live packets from ESP32...
                      </td>
                    </tr>
                  ) : (
                    logs.map((entry) => {
                      const isTankRoute =
                        entry.divertToTank || entry.action.startsWith('Tank Gate OPEN');
                      return (
                        <tr key={entry.id} className="hover:bg-slate-50/80 transition-colors">
                          <td className="py-2.5 px-4 font-medium text-slate-700 whitespace-nowrap tabular-nums">
                            {entry.time}
                          </td>
                          <td className="py-2.5 px-4 text-slate-700 whitespace-nowrap tabular-nums">
                            {entry.readings}
                          </td>
                          <td className="py-2.5 px-4 text-slate-600">{entry.trigger}</td>
                          <td className="py-2.5 px-4 whitespace-nowrap">
                            {isTankRoute ? (
                              <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md font-semibold bg-[#B9FF00]/25 border border-[#9FE000] text-slate-900">
                                <span className="w-2 h-2 rounded-full bg-[#B9FF00] border border-[#65A30D]" />
                                {entry.action}
                              </span>
                            ) : (
                              <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md font-semibold bg-blue-50 border border-blue-200 text-blue-900">
                                <span className="w-2 h-2 rounded-full bg-blue-600" />
                                {entry.action}
                              </span>
                            )}
                          </td>
                        </tr>
                      );
                    })
                  )}
                </tbody>
              </table>
            </div>
          </section>
        </div>
      </main>
    </div>
  );
}
