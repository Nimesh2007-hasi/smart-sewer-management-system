"use client";
import { useMemo, useState } from "react";
import { Download, Droplets } from "lucide-react";
import { useData } from "@/lib/data/store";
import { downloadCsv } from "@/lib/csv";
import { ago, fmtDateTime, fmtNum } from "@/lib/utils";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Select } from "@/components/ui/input";
import { Button } from "@/components/ui/button";
import { PageHeader, QualityBadge, Stat } from "@/components/common/status";
import { TimeSeries } from "@/components/common/charts";

export default function ReportsPage() {
  const { snap, now, quality } = useData();
  const [stationId, setStationId] = useState(snap.stations[0]?.id ?? "ST-01");
  const station = snap.stations.find((s) => s.id === stationId) ?? snap.stations[0];
  const rows = useMemo(() => (snap.history[stationId] ?? []).filter((r) => !r.availableSensors || r.availableSensors.includes("turbidity")), [snap.history, stationId]);
  const values = rows.map((r) => r.turbidity).filter(Number.isFinite);
  const latest = station ? snap.readings[station.id] : undefined;
  const average = values.length ? values.reduce((a, b) => a + b, 0) / values.length : 0;
  const maximum = values.length ? Math.max(...values) : 0;

  return (
    <>
      <PageHeader title="Turbidity history and reports" description="Historical turbidity readings saved by the Firebase Cloud Function. Values are cloudiness-index units, not NTU."
        actions={<Select aria-label="Station" value={stationId} onChange={(e) => setStationId(e.target.value)}>{snap.stations.map((s) => <option key={s.id} value={s.id}>{s.id} — {s.name}</option>)}</Select>} />
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <Stat label="Stored readings" value={rows.length} hint="RTDB recent + Firestore history" icon={<Droplets className="size-4" />} />
        <Stat label="Latest index" value={latest ? fmtNum(latest.turbidity, 1) : "—"} hint={latest ? ago(latest.ts, now) : "No data received"} />
        <Stat label="Average index" value={values.length ? fmtNum(average, 1) : "—"} />
        <Stat label="Maximum index" value={values.length ? fmtNum(maximum, 1) : "—"} />
      </div>
      <Card className="mt-4"><CardHeader className="flex-row items-center justify-between"><CardTitle>Stored turbidity trend</CardTitle>{<QualityBadge quality={quality(stationId)} />}</CardHeader><CardContent>
        {rows.length ? <TimeSeries data={rows} series={[{ key: "turbidity", label: "Cloudiness index", color: "#0FA3A3" }]} height={280} /> : <div className="py-12 text-center text-sm text-muted-foreground">No turbidity history yet. Connect the ESP32 and wait for the first reading.</div>}
      </CardContent></Card>
      <Card className="mt-4"><CardHeader className="flex-row items-center justify-between"><CardTitle>Recent stored readings</CardTitle><Button size="sm" variant="outline" disabled={!rows.length} onClick={() => downloadCsv(`turbidity-${stationId}.csv`, rows.map((r) => ({ timestamp: new Date(r.ts).toISOString(), station_id: r.stationId, cloudiness_index: r.turbidity, turbidity_adc: r.turbidityADC ?? "", sensor_voltage_v: r.turbidityVoltage ?? "", condition: r.turbidityCondition ?? "", unit: r.turbidityUnit ?? "index" })))}><Download />Export CSV</Button></CardHeader><CardContent>
        <div className="overflow-x-auto"><table className="w-full text-sm"><thead className="text-left text-xs text-muted-foreground"><tr><th className="py-2">Time</th><th className="text-right">Cloudiness index</th><th className="text-right">Raw ADC</th><th className="text-right">Voltage (V)</th><th className="text-right">Condition</th></tr></thead><tbody>
          {[...rows].reverse().slice(0, 30).map((r) => <tr key={`${r.stationId}-${r.ts}`} className="border-t"><td className="py-2 tabular-nums">{fmtDateTime(r.ts)}</td><td className="text-right tabular-nums">{fmtNum(r.turbidity, 1)}</td><td className="text-right tabular-nums">{r.turbidityADC === undefined ? "—" : fmtNum(r.turbidityADC, 1)}</td><td className="text-right tabular-nums">{r.turbidityVoltage === undefined ? "—" : fmtNum(r.turbidityVoltage, 3)}</td><td className="text-right">{r.turbidityCondition ?? "—"}</td></tr>)}
          {rows.length === 0 && <tr><td colSpan={5} className="py-8 text-center text-muted-foreground">No readings yet.</td></tr>}
        </tbody></table></div>
      </CardContent></Card>
      <p className="mt-3 text-xs text-muted-foreground">The Cloud Function stores one long-term Firestore record per minute. The latest short-window readings are also kept in Realtime Database. This report contains actual readings only; it does not generate synthetic sensor values.</p>
    </>
  );
}
