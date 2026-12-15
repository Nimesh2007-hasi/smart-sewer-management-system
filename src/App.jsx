import { useState, useEffect, useCallback } from 'react';
import {
  CheckCircle2,
  Droplets,
  FlaskConical,
  GitFork,
  Play,
  Radio,
  SlidersHorizontal,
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

// Threshold limits matched to the ESP32 edge node firmware
const THRESHOLDS = {
  phMin: 6.5,
  phMax: 8.5,
  turbidityMinAdc: 490, // ESP32 flags unsafe when turbidity ADC drops below 490
  tdsMax: 500,          // ESP32 TDS_LIMIT = 500 ppm
  tankWarning: 80,
};

const STATION_ID = 'ST-01';

// Read Firebase Realtime Database configuration from Vite .env
const ENV = typeof import.meta !== 'undefined' && import.meta.env ? import.meta.env : {};
const FIREBASE_DB_URL = (
  ENV.VITE_FIREBASE_DATABASE_URL ||
  ENV.REACT_APP_FIREBASE_DATABASE_URL ||
  'https://smart-sewer-management-default-rtdb.firebaseio.com'
).replace(/\/$/, '');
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

// Baseline station state displayed initially or during simulation
const INITIAL_STATION = {
  id: STATION_ID,
  name: 'Main Sewer Y-Junction',
  location: 'Sector A · Outfall Branch 1',
  lastUpdated: '10:25:04',
  telemetry: {
    ph: 7.2,
    turbidity: 620,
    tds: 320,
    tankLevel: 44,
    gasPpm: 18,
  },
  gate: {
    divertToTank: false,
    tankServoAngle: 0,
    canalServoAngle: 90,
    reason: 'All parameters within canal-safe limits',
  },
  history: [
    { time: '10:00', ph: 7.1, turbidity: 680, tds: 290 },
    { time: '10:05', ph: 7.3, turbidity: 650, tds: 310 },
    { time: '10:10', ph: 5.8, turbidity: 410, tds: 720 },
    { time: '10:15', ph: 5.6, turbidity: 390, tds: 780 },
    { time: '10:20', ph: 7.0, turbidity: 580, tds: 360 },
    { time: '10:25', ph: 7.2, turbidity: 620, tds: 320 },
  ],
};

const INITIAL_LOGS = [
  {
    id: 'EVT-106',
    time: '10:25:04',
    station: 'ST-01',
    readings: 'pH 7.2 · Turbidity 620 ADC · TDS 320 ppm · Gas 18 ppm · Tank 44%',
    trigger: 'Parameters within canal-safe limits',
    action: 'Canal Gate OPEN · Tank Gate CLOSED',
    divertToTank: false,
  },
  {
    id: 'EVT-105',
    time: '10:22:14',
    station: 'ST-01',
    readings: 'pH 5.6 · Turbidity 390 ADC · TDS 780 ppm · Gas 42 ppm · Tank 44%',
    trigger: 'Turbidity < 490 ADC & pH < 6.5',
    action: 'Tank Gate OPEN · Canal Gate CLOSED',
    divertToTank: true,
  },
  {
    id: 'EVT-104',
    time: '10:18:45',
    station: 'ST-01',
    readings: 'pH 7.0 · Turbidity 580 ADC · TDS 360 ppm · Gas 21 ppm · Tank 44%',
    trigger: 'Water quality recovered within safe window',
    action: 'Canal Gate OPEN · Tank Gate CLOSED',
    divertToTank: false,
  },
  {
    id: 'EVT-103',
    time: '10:15:12',
    station: 'ST-01',
    readings: 'pH 5.8 · Turbidity 410 ADC · TDS 720 ppm · Gas 39 ppm · Tank 43%',
    trigger: 'High TDS (> 500 ppm) & Cloudy (< 490 ADC)',
    action: 'Tank Gate OPEN · Canal Gate CLOSED',
    divertToTank: true,
  },
];

export default function App() {
  const [station, setStation] = useState(INITIAL_STATION);
  const [logs, setLogs] = useState(INITIAL_LOGS);
  // Toggle between 'simulation' mode and 'live' (.env Firebase RTDB) mode
  const [mode, setMode] = useState('simulation');
  const [autoDrift, setAutoDrift] = useState(true);
  const [liveStatus, setLiveStatus] = useState('');

  // Evaluate whether incoming water should go to the holding tank or the canal
  const evaluateRouting = useCallback((telemetry, overrideGateOpen = null) => {
    const issues = [];
    if (telemetry.ph < THRESHOLDS.phMin) issues.push(`Low pH (${telemetry.ph.toFixed(2)})`);
    if (telemetry.ph > THRESHOLDS.phMax) issues.push(`High pH (${telemetry.ph.toFixed(2)})`);
    if (telemetry.turbidity < THRESHOLDS.turbidityMinAdc) {
      issues.push(`Cloudy Turbidity (${Math.round(telemetry.turbidity)} ADC < 490)`);
    }
    if (telemetry.tds > THRESHOLDS.tdsMax) {
      issues.push(`High TDS (${Math.round(telemetry.tds)} ppm > 500)`);
    }

    const divert =
      overrideGateOpen !== null
        ? Boolean(overrideGateOpen)
        : issues.length > 0 && telemetry.tankLevel < 96;

    if (divert) {
      return {
        divertToTank: true,
        tankServoAngle: 90,
        canalServoAngle: 0,
        reason: issues.length > 0 ? issues.join(' · ') : 'ESP32 Diversion Gate OPEN',
      };
    }

    if (issues.length > 0 && telemetry.tankLevel >= 96) {
      return {
        divertToTank: false,
        tankServoAngle: 0,
        canalServoAngle: 90,
        reason: 'Tank full (96%+) — safety bypass active',
      };
    }

    return {
      divertToTank: false,
      tankServoAngle: 0,
      canalServoAngle: 90,
      reason: 'All parameters within canal-safe limits',
    };
  }, []);

  // Update station readings, chart history, and append to the scrollable event log
  const updateStationData = useCallback((nextTelemetry, overrideGateOpen = null, customTime = null) => {
    const now = new Date();
    const fullTime = customTime || now.toTimeString().split(' ')[0];
    const shortTime = fullTime.slice(0, 5);

    setStation((current) => {
      const gate = evaluateRouting(nextTelemetry, overrideGateOpen);

      const newEvent = {
        id: `EVT-${Date.now().toString().slice(-4)}`,
        time: fullTime,
        station: STATION_ID,
        readings: `pH ${nextTelemetry.ph.toFixed(2)} · Turbidity ${Math.round(
          nextTelemetry.turbidity
        )} ADC · TDS ${Math.round(nextTelemetry.tds)} ppm · Gas ${
          nextTelemetry.gasPpm
        } ppm · Tank ${Math.round(nextTelemetry.tankLevel)}%`,
        trigger: gate.reason,
        action: gate.divertToTank
          ? 'Tank Gate OPEN · Canal Gate CLOSED'
          : 'Canal Gate OPEN · Tank Gate CLOSED',
        divertToTank: gate.divertToTank,
      };

      setLogs((existing) => [newEvent, ...existing]);

      return {
        ...current,
        lastUpdated: fullTime,
        telemetry: nextTelemetry,
        gate,
        history: [
          ...current.history.slice(-11),
          {
            time: shortTime,
            ph: Number(nextTelemetry.ph.toFixed(2)),
            turbidity: Math.round(nextTelemetry.turbidity),
            tds: Math.round(nextTelemetry.tds),
          },
        ],
      };
    });
  }, [evaluateRouting]);

  // Simulation auto-drift loop when in Simulation mode
  useEffect(() => {
    if (mode !== 'simulation' || !autoDrift) return;

    const timer = setInterval(() => {
      setStation((current) => {
        const t = current.telemetry;
        const ph = Number(
          Math.min(9.2, Math.max(5.2, t.ph + (Math.random() - 0.5) * 0.25)).toFixed(2)
        );
        const turbidity = Math.round(
          Math.min(880, Math.max(380, t.turbidity + (Math.random() - 0.48) * 35))
        );
        const tds = Math.round(
          Math.min(950, Math.max(120, t.tds + (Math.random() - 0.48) * 45))
        );
        const gasPpm = Math.round(
          Math.min(75, Math.max(10, t.gasPpm + (Math.random() - 0.5) * 4))
        );
        const gate = evaluateRouting({ ph, turbidity, tds, tankLevel: t.tankLevel });
        const tankLevel = gate.divertToTank
          ? Math.min(100, t.tankLevel + 1)
          : t.tankLevel;

        const now = new Date();
        const fullTime = now.toTimeString().split(' ')[0];
        const shortTime = now.toTimeString().slice(0, 5);

        if (gate.divertToTank !== current.gate.divertToTank) {
          setLogs((existing) => [
            {
              id: `EVT-${Date.now().toString().slice(-4)}`,
              time: fullTime,
              station: STATION_ID,
              readings: `pH ${ph.toFixed(2)} · Turbidity ${turbidity} ADC · TDS ${tds} ppm · Gas ${gasPpm} ppm · Tank ${tankLevel}%`,
              trigger: gate.reason,
              action: gate.divertToTank
                ? 'Tank Gate OPEN · Canal Gate CLOSED'
                : 'Canal Gate OPEN · Tank Gate CLOSED',
              divertToTank: gate.divertToTank,
            },
            ...existing,
          ]);
        }

        return {
          ...current,
          lastUpdated: fullTime,
          telemetry: { ph, turbidity, tds, tankLevel, gasPpm },
          gate,
          history: [
            ...current.history.slice(-11),
            { time: shortTime, ph, turbidity, tds },
          ],
        };
      });
    }, 3500);

    return () => clearInterval(timer);
  }, [mode, autoDrift, evaluateRouting]);

  // Live Firebase Realtime Database streaming matched to ESP32 `/live/...` paths
  useEffect(() => {
    if (mode !== 'live') {
      return;
    }

    let isCancelled = false;
    let cachedToken = '';
    let tokenExpiresAt = 0;

    // Sign in with Firebase Auth REST API when API key & user credentials are in .env
    const getAuthQuery = async () => {
      if (FIREBASE_DB_SECRET) {
        return `?auth=${encodeURIComponent(FIREBASE_DB_SECRET)}`;
      }
      if (!FIREBASE_API_KEY || !FIREBASE_EMAIL || !FIREBASE_PASSWORD) {
        return '';
      }
      if (cachedToken && Date.now() < tokenExpiresAt) {
        return `?auth=${encodeURIComponent(cachedToken)}`;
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
        throw new Error('Firebase Auth sign-in failed. Check VITE_FIREBASE_API_KEY/EMAIL/PASSWORD in .env');
      }

      const authData = await authRes.json();
      cachedToken = authData.idToken;
      tokenExpiresAt = Date.now() + (Number(authData.expiresIn || 3600) - 120) * 1000;
      return `?auth=${encodeURIComponent(cachedToken)}`;
    };

    const fetchFirebase = async () => {
      try {
        const query = await getAuthQuery();
        const response = await fetch(`${FIREBASE_DB_URL}/live.json${query}`);
        if (!response.ok) {
          throw new Error(`HTTP ${response.status}`);
        }
        const liveData = await response.json();
        if (isCancelled) return;

        const reading = liveData?.stations?.[STATION_ID]?.reading;
        const tank = liveData?.tank;
        const valve = liveData?.valves?.['GATE-01'];

        if (reading) {
          setLiveStatus('');

          const phVal = Number(reading.ph ?? 7.0);
          const turbidityVal = Number(reading.turbidityADC ?? reading.turbidity ?? 600);
          const tdsVal = Number(reading.tds ?? reading.tds_ppm ?? 100);
          const tankPct = Math.round(
            Number(tank?.levelPct ?? reading.levelPct ?? 0)
          );
          const espGateOpen =
            typeof reading.gateOpen === 'boolean'
              ? reading.gateOpen
              : valve?.commanded === 'tank';

          // Format ESP32 NTP timestamp if valid, otherwise use current local time
          const tsMs = Number(reading.ts ?? 0);
          const formattedTime =
            tsMs > 1700000000000 && tsMs < 1900000000000
              ? new Date(tsMs).toTimeString().split(' ')[0]
              : new Date().toTimeString().split(' ')[0];

          updateStationData(
            {
              ph: phVal,
              turbidity: turbidityVal,
              tds: tdsVal,
              tankLevel: tankPct,
              gasPpm: Number(reading.gasPpm ?? 18),
            },
            espGateOpen,
            formattedTime
          );
        } else {
          setLiveStatus(
            `Connected to Firebase — waiting for ESP32 data at /live/stations/${STATION_ID}/reading`
          );
        }
      } catch (err) {
        if (isCancelled) return;
        setLiveStatus(
          err?.message?.includes('Auth')
            ? err.message
            : 'Unable to reach Firebase RTDB. Ensure .env is saved & server restarted.'
        );
      }
    };

    fetchFirebase();
    const interval = setInterval(fetchFirebase, 2000);
    return () => {
      isCancelled = true;
      clearInterval(interval);
    };
  }, [mode, updateStationData]);

  // Quick simulation presets for demonstration
  const triggerSimulationScenario = (type) => {
    if (type === 'clean') {
      updateStationData({
        ph: 7.2,
        turbidity: 640,
        tds: 280,
        tankLevel: station.telemetry.tankLevel,
        gasPpm: 16,
      });
    } else if (type === 'toxic') {
      updateStationData({
        ph: 4.8,
        turbidity: 390,
        tds: 780,
        tankLevel: Math.min(100, station.telemetry.tankLevel + 3),
        gasPpm: 58,
      });
    } else if (type === 'highTank') {
      updateStationData({
        ph: station.telemetry.ph,
        turbidity: station.telemetry.turbidity,
        tds: station.telemetry.tds,
        tankLevel: 86,
        gasPpm: station.telemetry.gasPpm,
      });
    }
  };

  const isDiverting = station.gate.divertToTank;
  const isPhOut =
    station.telemetry.ph < THRESHOLDS.phMin || station.telemetry.ph > THRESHOLDS.phMax;
  const isTurbidityUnsafe = station.telemetry.turbidity < THRESHOLDS.turbidityMinAdc;
  const isTdsHigh = station.telemetry.tds > THRESHOLDS.tdsMax;
  const isGasHigh = station.telemetry.gasPpm > 50;
  const isTankHigh = station.telemetry.tankLevel >= THRESHOLDS.tankWarning;
  const tankLiters = Math.round((station.telemetry.tankLevel / 100) * 5000);

  return (
    <div
      className="w-full min-h-screen bg-[#F8FAFC] text-[#0F172A]"
      style={{ fontFamily: "'Plus Jakarta Sans', 'Inter', system-ui, sans-serif" }}
    >
      {/* Top Navigation & Mode Toggle Bar */}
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
                  IoT Level 4 Observer
                </span>
              </div>
              <p className="text-xs text-slate-500 mt-0.5 tabular-nums">
                Node {station.id} · {station.name} · Last Updated: {station.lastUpdated}
              </p>
            </div>
          </div>

          {/* Live / Simulation Mode Switcher */}
          <div className="inline-flex items-center p-1 rounded-lg bg-slate-100 border border-[#E2E8F0]">
            <button
              onClick={() => setMode('live')}
              className={`inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-md text-xs font-semibold transition cursor-pointer ${
                mode === 'live'
                  ? 'bg-[#2563EB] text-white shadow-xs'
                  : 'text-slate-600 hover:text-[#0F172A]'
              }`}
            >
              <Radio className="w-3.5 h-3.5" />
              <span>Live</span>
            </button>

            <button
              onClick={() => {
                setLiveStatus('');
                setMode('simulation');
              }}
              className={`inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-md text-xs font-semibold transition cursor-pointer ${
                mode === 'simulation'
                  ? 'bg-white text-[#0F172A] border border-[#E2E8F0] shadow-xs'
                  : 'text-slate-600 hover:text-[#0F172A]'
              }`}
            >
              <Play className="w-3.5 h-3.5 text-[#2563EB]" />
              <span>Simulation</span>
            </button>
          </div>
        </div>
      </header>

      {/* Live .env Status Notice (only shown if Live mode has a connection message) */}
      {mode === 'live' && liveStatus && (
        <div className="w-full bg-blue-50 border-b border-blue-200 px-6 py-2 text-xs text-blue-900 flex items-center justify-between">
          <span>{liveStatus}</span>
          <span className="font-mono text-[11px] text-blue-700">.env Firebase Stream</span>
        </div>
      )}

      {/* Simulation Controls Bar (shown when Simulation mode is active) */}
      {mode === 'simulation' && (
        <div className="w-full bg-slate-100/80 border-b border-[#E2E8F0] px-6 py-2.5">
          <div className="w-full flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-center gap-2 text-xs text-slate-600">
              <SlidersHorizontal className="w-3.5 h-3.5 text-[#2563EB]" />
              <span className="font-semibold text-[#0F172A]">Simulation Controls:</span>
              <span>Test wastewater quality scenarios and automated Y-junction routing</span>
            </div>

            <div className="flex flex-wrap items-center gap-2 text-xs">
              <button
                onClick={() => triggerSimulationScenario('clean')}
                className="px-3 py-1.5 rounded-md font-semibold bg-white border border-[#E2E8F0] text-[#0F172A] hover:bg-slate-50 transition cursor-pointer"
              >
                Simulate Clean Flow
              </button>
              <button
                onClick={() => triggerSimulationScenario('toxic')}
                className="px-3 py-1.5 rounded-md font-semibold bg-white border border-[#E2E8F0] text-[#0F172A] hover:bg-slate-50 transition cursor-pointer"
              >
                Simulate Bad Water Spike
              </button>
              <button
                onClick={() => triggerSimulationScenario('highTank')}
                className="px-3 py-1.5 rounded-md font-semibold bg-white border border-[#E2E8F0] text-[#0F172A] hover:bg-slate-50 transition cursor-pointer"
              >
                Simulate High Tank (86%)
              </button>
              <button
                onClick={() => setAutoDrift(!autoDrift)}
                className="px-3 py-1.5 rounded-md font-semibold bg-slate-200/80 text-slate-700 hover:bg-slate-200 transition cursor-pointer"
              >
                {autoDrift ? 'Pause Auto-Drift' : 'Resume Auto-Drift'}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Main Dashboard Grid */}
      <main className="w-full px-6 py-5 space-y-5">
        {/* Top Row: Y-Junction Gate (5 cols) + 4 Permanent Sensors (4 cols) + Vertical Tank (3 cols) */}
        <div className="grid grid-cols-1 xl:grid-cols-12 gap-5 items-stretch">
          {/* Card 1: Y-Junction Dual-Servo Gate Control */}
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

              {/* Simple Y-Junction Schematic + Servo Positions */}
              <div className="grid grid-cols-1 sm:grid-cols-12 gap-4 items-center my-4">
                <div className="sm:col-span-5 bg-slate-50 rounded-lg border border-[#E2E8F0] p-3 flex items-center justify-center">
                  <svg
                    viewBox="0 0 210 130"
                    className="w-full max-w-[190px] h-auto"
                    aria-label="Y-Junction Valve Diagram"
                  >
                    {/* Inlet Pipe */}
                    <path
                      d="M 12 65 L 82 65"
                      stroke="#475569"
                      strokeWidth="14"
                      strokeLinecap="round"
                    />
                    {/* Tank Branch (Upper) - #B9FF00 when diverting to tank */}
                    <path
                      d="M 82 65 L 180 24"
                      stroke={isDiverting ? '#B9FF00' : '#CBD5E1'}
                      strokeWidth="12"
                      strokeLinecap="round"
                    />
                    {/* Canal Branch (Lower) - Unchanged calm blue when open */}
                    <path
                      d="M 82 65 L 180 106"
                      stroke={!isDiverting ? '#2563EB' : '#CBD5E1'}
                      strokeWidth="12"
                      strokeLinecap="round"
                    />
                    {/* Servo Gate Markers */}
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

                {/* Mutually Exclusive Servo Statuses */}
                <div className="sm:col-span-7 space-y-2.5">
                  {/* Tank Side Card: #B9FF00 when Tank Gate OPEN, neutral slate when CLOSED */}
                  <div
                    className={`p-3 rounded-lg border flex items-center justify-between transition-colors ${
                      isDiverting
                        ? 'bg-[#B9FF00]/20 border-[#9FE000]'
                        : 'bg-slate-50 border-[#E2E8F0]'
                    }`}
                  >
                    <div>
                      <div className="text-xs font-bold text-[#0F172A]">
                        Servo A · Holding Tank Gate
                      </div>
                      <div className="text-xs text-slate-600 tabular-nums">
                        Angle: {station.gate.tankServoAngle}°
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

                  {/* Canal Side Card: Unchanged calm blue/slate styling */}
                  <div
                    className={`p-3 rounded-lg border flex items-center justify-between transition-colors ${
                      !isDiverting
                        ? 'bg-[#EFF6FF] border-blue-200'
                        : 'bg-slate-50 border-[#E2E8F0]'
                    }`}
                  >
                    <div>
                      <div className="text-xs font-bold text-[#0F172A]">
                        Servo B · Canal Outfall Gate
                      </div>
                      <div className="text-xs text-slate-500 tabular-nums">
                        Angle: {station.gate.canalServoAngle}°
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
                <strong className="text-[#0F172A]">Decision Basis:</strong> {station.gate.reason}
              </span>
              <span className="text-slate-400 tabular-nums shrink-0">{station.lastUpdated}</span>
            </div>
          </section>

          {/* Card 2: In-Stream Water & Gas Sensor Readouts (4 Permanent Cards) */}
          <section className="xl:col-span-4 bg-white rounded-xl border border-[#E2E8F0] p-5 flex flex-col justify-between">
            <div className="flex items-center justify-between pb-3 border-b border-slate-100">
              <span className="text-xs font-semibold uppercase tracking-wider text-slate-400">
                Station Sensor Telemetry
              </span>
              <span className="text-xs text-slate-400">ESP32 ADC1</span>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 my-3 flex-1">
              {/* pH Sensor */}
              <div className="p-3.5 rounded-lg bg-slate-50 border border-[#E2E8F0] flex flex-col justify-between">
                <div className="flex items-center justify-between">
                  <span className="text-xs font-semibold text-slate-500 flex items-center gap-1.5">
                    <FlaskConical className="w-3.5 h-3.5 text-[#2563EB]" />
                    pH Level
                  </span>
                  <span className="text-[11px] font-semibold px-2 py-0.5 rounded bg-white border border-[#E2E8F0] text-slate-700">
                    {isPhOut ? 'Out of Range' : 'Normal'}
                  </span>
                </div>
                <div className="my-2 tabular-nums">
                  <span className="text-2xl font-bold text-[#0F172A]">
                    {station.telemetry.ph.toFixed(2)}
                  </span>
                  <span className="text-xs text-slate-500 ml-1">pH</span>
                </div>
                <div className="text-[11px] text-slate-500">Safe Window: 6.5 – 8.5</div>
              </div>

              {/* Turbidity Sensor */}
              <div className="p-3.5 rounded-lg bg-slate-50 border border-[#E2E8F0] flex flex-col justify-between">
                <div className="flex items-center justify-between">
                  <span className="text-xs font-semibold text-slate-500 flex items-center gap-1.5">
                    <Waves className="w-3.5 h-3.5 text-[#2563EB]" />
                    Turbidity
                  </span>
                  <span className="text-[11px] font-semibold px-2 py-0.5 rounded bg-white border border-[#E2E8F0] text-slate-700">
                    {isTurbidityUnsafe ? 'Cloudy' : 'Normal'}
                  </span>
                </div>
                <div className="my-2 tabular-nums">
                  <span className="text-2xl font-bold text-[#0F172A]">
                    {Math.round(station.telemetry.turbidity)}
                  </span>
                  <span className="text-xs text-slate-500 ml-1">ADC</span>
                </div>
                <div className="text-[11px] text-slate-500">Safe Threshold: &gt; 490 ADC</div>
              </div>

              {/* TDS Sensor */}
              <div className="p-3.5 rounded-lg bg-slate-50 border border-[#E2E8F0] flex flex-col justify-between">
                <div className="flex items-center justify-between">
                  <span className="text-xs font-semibold text-slate-500 flex items-center gap-1.5">
                    <Droplets className="w-3.5 h-3.5 text-[#2563EB]" />
                    TDS Conductivity
                  </span>
                  <span className="text-[11px] font-semibold px-2 py-0.5 rounded bg-white border border-[#E2E8F0] text-slate-700">
                    {isTdsHigh ? 'High' : 'Normal'}
                  </span>
                </div>
                <div className="my-2 tabular-nums">
                  <span className="text-2xl font-bold text-[#0F172A]">
                    {Math.round(station.telemetry.tds)}
                  </span>
                  <span className="text-xs text-slate-500 ml-1">ppm</span>
                </div>
                <div className="text-[11px] text-slate-500">Threshold: &le; 500 ppm</div>
              </div>

              {/* Permanent Gas Sensor Card */}
              <div className="p-3.5 rounded-lg bg-slate-50 border border-[#E2E8F0] flex flex-col justify-between">
                <div className="flex items-center justify-between">
                  <span className="text-xs font-semibold text-slate-500 flex items-center gap-1.5">
                    <Wind className="w-3.5 h-3.5 text-[#2563EB]" />
                    Gas (CH₄ / H₂S)
                  </span>
                  <span className="text-[11px] font-semibold px-2 py-0.5 rounded bg-white border border-[#E2E8F0] text-slate-700">
                    {isGasHigh ? 'High' : 'Normal'}
                  </span>
                </div>
                <div className="my-2 tabular-nums">
                  <span className="text-2xl font-bold text-[#0F172A]">
                    {station.telemetry.gasPpm}
                  </span>
                  <span className="text-xs text-slate-500 ml-1">ppm</span>
                </div>
                <div className="text-[11px] text-slate-500">Threshold: &le; 50 ppm</div>
              </div>
            </div>

            <div className="pt-2.5 border-t border-slate-100 flex items-center justify-between text-xs text-slate-500">
              <span>Node Mode: Autonomous Local Triage</span>
              <span className="font-semibold text-slate-700">Firebase Synced</span>
            </div>
          </section>

          {/* Card 3: Vertical Holding Tank Level (Ultrasonic) */}
          <section className="xl:col-span-3 bg-white rounded-xl border border-[#E2E8F0] p-5 flex flex-col justify-between">
            <div className="flex items-center justify-between pb-3 border-b border-slate-100">
              <div>
                <span className="text-xs font-semibold uppercase tracking-wider text-slate-400">
                  Holding Tank (Ultrasonic)
                </span>
                <h3 className="text-sm font-bold text-[#0F172A] mt-0.5">Tank Level Monitor</h3>
              </div>
              <span className="px-2.5 py-0.5 rounded-md text-xs font-semibold bg-slate-100 text-slate-700 border border-[#E2E8F0]">
                {isTankHigh ? 'Near Capacity' : 'Normal'}
              </span>
            </div>

            {/* Vertical Tank Vessel + Readout & Permanent Timestamp */}
            <div className="my-3 flex items-center justify-center gap-5 flex-1">
              {/* Vertical Tank Graphic */}
              <div className="flex flex-col items-center">
                <div className="w-14 h-2.5 bg-slate-200 border border-slate-300 rounded-t-sm" />
                <div className="relative w-24 h-44 bg-slate-50 border-2 border-slate-300 rounded-b-lg overflow-hidden flex flex-col justify-end">
                  {/* 80% Alert Threshold Line */}
                  <div
                    className="absolute left-0 right-0 border-t border-dashed border-slate-500 z-20 flex justify-end pr-1"
                    style={{ bottom: '80%' }}
                  >
                    <span className="text-[9px] font-semibold text-slate-600 -mt-3.5 bg-white/90 px-1 rounded">
                      80%
                    </span>
                  </div>

                  {/* #B9FF00 Acid Lime Holding Tank Water Fill with Meniscus Highlight */}
                  <div
                    className="w-full bg-[#B9FF00] border-t-2 border-[#A3E600] transition-all duration-500"
                    style={{ height: `${Math.min(100, station.telemetry.tankLevel)}%` }}
                  />

                  {/* Centered Percentage Badge */}
                  <div className="absolute inset-0 flex items-center justify-center z-30 pointer-events-none">
                    <span className="px-2.5 py-1 rounded-md bg-white/95 border border-[#E2E8F0] text-sm font-bold text-[#0F172A] tabular-nums shadow-xs">
                      {station.telemetry.tankLevel}%
                    </span>
                  </div>
                </div>
              </div>

              {/* Tank Volume & Permanently Visible Last Updated Timestamp */}
              <div className="space-y-3">
                <div>
                  <div className="text-[11px] font-medium text-slate-500">Stored Volume</div>
                  <div className="text-lg font-bold text-[#0F172A] tabular-nums">
                    {tankLiters.toLocaleString()} L
                  </div>
                  <div className="text-[11px] text-slate-400">Capacity: 5,000 L</div>
                </div>

                <div>
                  <div className="text-[11px] font-medium text-slate-500">Remaining Space</div>
                  <div className="text-sm font-semibold text-slate-700 tabular-nums">
                    {100 - station.telemetry.tankLevel}% ({5000 - tankLiters} L)
                  </div>
                </div>

                <div className="p-2.5 rounded-lg bg-slate-50 border border-[#E2E8F0]">
                  <div className="text-[10px] font-semibold uppercase text-slate-400">
                    Last Updated
                  </div>
                  <div className="text-xs font-bold text-[#0F172A] tabular-nums mt-0.5">
                    {station.lastUpdated}
                  </div>
                </div>
              </div>
            </div>

            <div className="pt-2.5 border-t border-slate-100 flex items-center justify-between text-xs text-slate-500">
              <span>Sensor: HC-SR04</span>
              <span className="font-semibold text-slate-700">
                {isTankHigh ? 'Dispatch Disposal Truck' : 'Storage Available'}
              </span>
            </div>
          </section>
        </div>

        {/* Middle Row: Full-Width Dual-Axis Water Quality Chart */}
        <section className="w-full bg-white rounded-xl border border-[#E2E8F0] p-5">
          <div className="flex flex-wrap items-center justify-between gap-3 pb-3 mb-4 border-b border-slate-100">
            <div>
              <span className="text-xs font-semibold uppercase tracking-wider text-slate-400">
                Real-Time Sensor Trends
              </span>
              <h3 className="text-base font-bold text-[#0F172A] mt-0.5">
                TDS (ppm), Turbidity (ADC) &amp; pH Level vs. Diversion Thresholds
              </h3>
            </div>
            <div className="flex flex-wrap items-center gap-4 text-xs font-semibold">
              <span className="inline-flex items-center gap-1.5 text-[#2563EB]">
                <span className="w-2.5 h-2.5 rounded-full bg-[#2563EB]" />
                TDS (ppm)
              </span>
              <span className="inline-flex items-center gap-1.5 text-[#0D9488]">
                <span className="w-2.5 h-2.5 rounded-full bg-[#0D9488]" />
                Turbidity (ADC)
              </span>
              <span className="inline-flex items-center gap-1.5 text-[#6366F1]">
                <span className="w-2.5 h-2.5 rounded-full bg-[#6366F1]" />
                pH (0–14)
              </span>
            </div>
          </div>

          <div className="h-64 w-full">
            <ResponsiveContainer width="100%" height="100%">
              <ComposedChart
                data={station.history}
                margin={{ top: 10, right: 20, left: 0, bottom: 0 }}
              >
                <CartesianGrid strokeDasharray="3 3" stroke="#E2E8F0" />
                <XAxis
                  dataKey="time"
                  tick={{ fontSize: 12, fill: '#64748B' }}
                  stroke="#CBD5E1"
                />
                {/* Left Axis: TDS and Turbidity */}
                <YAxis
                  yAxisId="left"
                  tick={{ fontSize: 12, fill: '#64748B' }}
                  stroke="#CBD5E1"
                />
                {/* Right Axis: pH Scale (0 to 14) */}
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
                {/* Threshold Reference Lines */}
                <ReferenceLine
                  yAxisId="left"
                  y={THRESHOLDS.tdsMax}
                  stroke="#2563EB"
                  strokeDasharray="4 4"
                  label={{
                    value: 'TDS Limit (500)',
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
                    value: 'Turbidity Min (490)',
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
                  strokeWidth={2.5}
                  dot={{ r: 3 }}
                />
                <Line
                  yAxisId="right"
                  type="monotone"
                  dataKey="ph"
                  name="pH Level"
                  stroke="#6366F1"
                  strokeWidth={2.5}
                  dot={{ r: 3 }}
                />
              </ComposedChart>
            </ResponsiveContainer>
          </div>
        </section>

        {/* Bottom Row: Full-Width Scrollable Recent Triage Event Log */}
        <section className="w-full bg-white rounded-xl border border-[#E2E8F0] overflow-hidden">
          <div className="px-5 py-3.5 border-b border-[#E2E8F0] flex flex-wrap items-center justify-between gap-2">
            <div>
              <h3 className="text-base font-bold text-[#0F172A]">Recent Triage Event Log</h3>
              <p className="text-xs text-slate-500">
                Complete history of automated Y-junction routing decisions synced with Firebase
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
                  <th className="py-3 px-4">Station</th>
                  <th className="py-3 px-4">Sensor Readings</th>
                  <th className="py-3 px-4">Decision Reason</th>
                  <th className="py-3 px-4">Gate Action Taken</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {logs.map((entry) => {
                  const isTankRoute =
                    entry.divertToTank || entry.action.startsWith('Tank Gate OPEN');
                  return (
                    <tr key={entry.id} className="hover:bg-slate-50/80 transition-colors">
                      <td className="py-2.5 px-4 font-medium text-slate-700 whitespace-nowrap tabular-nums">
                        {entry.time}
                      </td>
                      <td className="py-2.5 px-4 whitespace-nowrap">
                        <span className="px-2 py-0.5 rounded bg-slate-100 border border-[#E2E8F0] font-semibold text-slate-700">
                          {entry.station}
                        </span>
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
                })}
              </tbody>
            </table>
          </div>
        </section>
      </main>
    </div>
  );
}