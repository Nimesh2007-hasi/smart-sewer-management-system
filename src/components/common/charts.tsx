"use client";
import { CartesianGrid, Line, LineChart, ReferenceLine, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";
import { fmtTime } from "@/lib/utils";

export interface Series { key: string; label: string; color: string; right?: boolean }
export interface Ref { y: number; label: string; color: string }

/** Live-friendly line chart: no animation (so ticks don't jitter), timestamps on the X axis. */
export function TimeSeries({ data, series, height = 200, thresholds: refs = [], domain, unit, xKey = "ts", xFormat }: {
  data: object[]; series: Series[]; height?: number; thresholds?: Ref[]; domain?: [number | "auto", number | "auto"]; unit?: string; xKey?: string; xFormat?: (v: number | string) => string;
}) {
  const fx = xFormat ?? ((v: number | string) => fmtTime(Number(v)));
  const hasRight = series.some((s) => s.right);
  return (
    <div style={{ height }} className="w-full">
      <ResponsiveContainer>
        <LineChart data={data} margin={{ top: 6, right: hasRight ? 4 : 10, left: -12, bottom: 0 }}>
          <CartesianGrid stroke="#E3EAF3" vertical={false} />
          <XAxis dataKey={xKey} tickFormatter={fx} tick={{ fontSize: 11, fill: "#5B6B80" }} tickLine={false} axisLine={false} minTickGap={36} />
          <YAxis yAxisId="l" domain={domain ?? ["auto", "auto"]} tick={{ fontSize: 11, fill: "#5B6B80" }} tickLine={false} axisLine={false} width={44} unit={unit} />
          {hasRight && <YAxis yAxisId="r" orientation="right" tick={{ fontSize: 11, fill: "#5B6B80" }} tickLine={false} axisLine={false} width={44} />}
          <Tooltip labelFormatter={(v) => fx(v as number)} contentStyle={{ fontSize: 12, borderRadius: 8, borderColor: "#DCE4EE" }} />
          {refs.map((r) => <ReferenceLine key={r.label} yAxisId="l" y={r.y} stroke={r.color} strokeDasharray="4 4" label={{ value: r.label, fontSize: 10, fill: r.color, position: "insideTopRight" }} />)}
          {series.map((s) => <Line key={s.key} yAxisId={s.right ? "r" : "l"} type="monotone" dataKey={s.key} name={s.label} stroke={s.color} strokeWidth={2} dot={false} isAnimationActive={false} />)}
        </LineChart>
      </ResponsiveContainer>
    </div>
  );
}
