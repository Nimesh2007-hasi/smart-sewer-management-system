import { cn } from "@/lib/utils";
import type { TankStatus } from "@/shared/types";

const WATER: Record<TankStatus, string> = { normal: "#1E6FD9", high: "#C98206", critical: "#D9342B", full: "#D9342B", "sensor-fault": "#94A3B8" };

/** Visual water-level indicator for the underground holding tank. */
export function TankGauge({ levelPct, highPct, criticalPct, status, className, compact }: {
  levelPct: number; highPct: number; criticalPct: number; status: TankStatus; className?: string; compact?: boolean;
}) {
  const H = 240; const W = 140;
  const pct = Math.max(0, Math.min(100, levelPct));
  const y = H - (pct / 100) * H;
  const color = WATER[status];
  const mark = (p: number, c: string, label: string) => {
    const ly = H - (p / 100) * H;
    return (
      <g key={label}>
        <line x1={0} x2={W} y1={ly} y2={ly} stroke={c} strokeWidth={1.5} strokeDasharray="5 4" />
        <text x={W + 8} y={ly + 4} fontSize={11} fill={c} fontWeight={600}>{label} {p}%</text>
      </g>
    );
  };
  return (
    <svg viewBox={`-8 -8 ${W + 118} ${H + 16}`} className={cn(compact ? "h-44" : "h-72", "w-auto", className)} role="img"
      aria-label={`Holding tank ${pct.toFixed(0)} percent full, status ${status}`}>
      <defs>
        <clipPath id="tankClip"><rect x={0} y={0} width={W} height={H} rx={10} /></clipPath>
        <linearGradient id="waterFill" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0" stopColor={color} stopOpacity={0.85} /><stop offset="1" stopColor={color} stopOpacity={1} />
        </linearGradient>
      </defs>
      <rect x={0} y={0} width={W} height={H} rx={10} fill="#F3F6FA" />
      <g clipPath="url(#tankClip)">
        <g style={{ transform: `translateY(${y}px)`, transition: "transform 1.2s ease" }}>
          <path className="wave" fill="url(#waterFill)" d="M0 0 Q 15 -7 30 0 T 60 0 T 90 0 T 120 0 T 150 0 T 180 0 T 210 0 T 240 0 T 270 0 V 300 H 0 Z" />
        </g>
        {[25, 50, 75].map((p) => <line key={p} x1={0} x2={10} y1={H - (p / 100) * H} y2={H - (p / 100) * H} stroke="#fff" strokeOpacity={0.7} />)}
      </g>
      <rect x={0} y={0} width={W} height={H} rx={10} fill="none" stroke="#0A1F3D" strokeWidth={2.5} />
      {mark(highPct, "#B97500", "High")}
      {mark(criticalPct, "#D9342B", "Critical")}
      <text x={W / 2} y={H / 2 + 8} textAnchor="middle" fontSize={30} fontWeight={700} fill={pct > 52 ? "#fff" : "#0A1F3D"} style={{ fontVariantNumeric: "tabular-nums" }}>{pct.toFixed(0)}%</text>
    </svg>
  );
}
