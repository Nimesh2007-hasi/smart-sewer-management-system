import type { Snapshot, StationStatus } from "@/shared/types";
import { STATIONS } from "@/lib/network";

const C = { teal: "#0FA3A3", off: "#C5D0DD", ok: "#1E9E5A", warn: "#C98206", crit: "#D9342B", navy: "#0A1F3D", blue: "#1E6FD9", mute: "#5B6B80" };
const statusColor = (s: StationStatus) => (s === "normal" ? C.ok : s === "warning" ? C.warn : s === "critical" ? C.crit : "#94A3B8");

/**
 * Process schematic of the diversion system. The highlighted route is the one the CONTROLLER reports
 * (valve feedback) — not the one that was commanded.
 */
export function FlowSchematic({ snap, statuses }: { snap: Snapshot; statuses: Record<string, StationStatus> }) {
  const fb = snap.valve.feedback;
  const toTank = fb === "tank"; const toNormal = fb === "normal"; const moving = fb === "moving"; const bad = fb === "fault" || fb === "unknown";
  const upstream = C.teal;
  const normalCol = toNormal ? C.teal : moving ? C.warn : C.off;
  const tankCol = toTank ? C.blue : moving ? C.warn : C.off;
  const gateCol = bad ? C.crit : moving ? C.warn : C.ok;
  const pos = [70, 150, 235, 305, 520, 650];
  const tp = snap.tank.levelPct;
  const tankColor = snap.tank.status === "normal" ? C.blue : snap.tank.status === "high" ? C.warn : C.crit;
  return (
    <svg viewBox="0 0 740 270" className="w-full" role="img" aria-label={`Diversion schematic. Gate feedback: ${fb}.`}>
      <text x={14} y={46} fontSize={11} fill={C.mute}>Upstream</text>
      {/* upstream channel */}
      <line x1={20} y1={90} x2={360} y2={90} stroke={upstream} strokeWidth={10} strokeLinecap="round" className={toNormal || toTank ? "flow" : ""} />
      {/* normal route */}
      <line x1={360} y1={90} x2={715} y2={90} stroke={normalCol} strokeWidth={10} strokeLinecap="round" className={toNormal ? "flow" : ""} strokeDasharray={toNormal ? undefined : "2 14"} />
      {/* tank branch */}
      <polyline points="360,90 360,195 430,195" fill="none" stroke={tankCol} strokeWidth={10} strokeLinejoin="round" strokeLinecap="round" className={toTank ? "flow" : ""} strokeDasharray={toTank ? undefined : "2 14"} />
      {/* tank */}
      <rect x={430} y={150} width={150} height={90} rx={8} fill="#F3F6FA" stroke={C.navy} strokeWidth={2.5} />
      <clipPath id="sTank"><rect x={432} y={152} width={146} height={86} rx={6} /></clipPath>
      <rect x={432} y={152 + 86 * (1 - tp / 100)} width={146} height={86 * (tp / 100)} fill={tankColor} opacity={0.85} clipPath="url(#sTank)" style={{ transition: "all 1s" }} />
      <text x={505} y={200} fontSize={18} fontWeight={700} textAnchor="middle" fill={tp > 55 ? "#fff" : C.navy}>{tp.toFixed(0)}%</text>
      <text x={505} y={258} fontSize={11} textAnchor="middle" fill={C.mute}>Holding tank</text>
      {/* gate */}
      <g>
        <rect x={340} y={68} width={40} height={44} rx={6} fill="#fff" stroke={gateCol} strokeWidth={3} />
        <rect x={350} y={78} width={20} height={24} rx={3} fill={gateCol} opacity={0.18} />
        <path d={toTank ? "M352 100 L360 80 L368 100" : toNormal ? "M350 90 H370" : "M352 86 H368 M352 94 H368"} stroke={gateCol} strokeWidth={3} fill="none" strokeLinecap="round" />
        <text x={360} y={132} fontSize={11} textAnchor="middle" fontWeight={600} fill={C.navy}>Gate G-01</text>
        <text x={360} y={146} fontSize={10} textAnchor="middle" fill={gateCol} fontWeight={600}>{{ normal: "Normal", tank: "To tank", moving: "Moving", fault: "FAULT", unknown: "Unknown" }[fb]}</text>
      </g>
      {/* station nodes */}
      {STATIONS.map((st, i) => (
        <g key={st.id}>
          <circle cx={pos[i]} cy={90} r={9} fill="#fff" stroke={statusColor(statuses[st.id] ?? "offline")} strokeWidth={4} />
          <text x={pos[i]} y={66} fontSize={10} textAnchor="middle" fill={C.navy} fontWeight={600}>{st.id}</text>
        </g>
      ))}
      <text x={600} y={118} fontSize={11} fill={C.mute}>{toNormal ? "Normal route (open)" : "Normal route"}</text>
      <text x={372} y={188} fontSize={11} fill={C.mute}>{toTank ? "Holding-tank route (open)" : "Holding-tank route"}</text>
      <text x={715} y={74} fontSize={11} textAnchor="end" fill={C.mute}>To outfall</text>
    </svg>
  );
}
