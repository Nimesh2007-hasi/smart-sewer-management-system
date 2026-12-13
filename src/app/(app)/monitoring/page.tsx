"use client";
import { useMemo, useState } from "react";
import { Droplets } from "lucide-react";
import { useData } from "@/lib/data/store";
import { stationStatus } from "@/lib/derive";
import { ago, fmtDateTime, fmtNum } from "@/lib/utils";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Select } from "@/components/ui/input";
import { PageHeader, QualityBadge, StatusBadge } from "@/components/common/status";
import { TimeSeries } from "@/components/common/charts";

export default function MonitoringPage() {
  const { snap, now, online, source, quality } = useData();
  const [id, setId] = useState(snap.stations[0]?.id ?? "ST-01");
  const [win, setWin] = useState(60);
  const st = snap.stations.find((s) => s.id === id) ?? snap.stations[0];
  const r = st ? snap.readings[st.id] : undefined;
  const q = quality(st?.id ?? id);
  const det = snap.settings.detection;
  const data = useMemo(() => (snap.history[id] ?? []).slice(-win), [snap.history, id, win]);
  const dev = st ? snap.devices.find((d) => d.id === st.deviceId) : undefined;
  const dim = q === "stale" || q === "offline";
  const hasTurbidity = !!r && (!r.availableSensors || r.availableSensors.includes("turbidity"));

  return (
    <>
      <PageHeader title="Live turbidity monitoring" description="Live turbidity readings received from the ESP32 station. The displayed value is an ADC-derived cloudiness index, not NTU."
        actions={<><Select aria-label="Station" value={id} onChange={(e) => setId(e.target.value)}>{snap.stations.map((s) => <option key={s.id} value={s.id}>{s.id} — {s.name}</option>)}</Select>
          <Select aria-label="History window" value={win} onChange={(e) => setWin(Number(e.target.value))}><option value={12}>Latest 12 readings</option><option value={60}>Last 2 min</option><option value={150}>Last 5 min</option></Select></>} />

      <Card className="mb-4"><CardContent className="flex flex-wrap items-center gap-x-6 gap-y-2 pt-4 text-sm">
        <div><div className="text-xs text-muted-foreground">Station</div><div className="font-semibold text-navy-900">{st?.name ?? "No station configured"}</div></div>
        <div><div className="text-xs text-muted-foreground">Controller</div><div className="font-medium">{st?.deviceId ?? "—"} {dev && <span className="text-muted-foreground">· {dev.rssi} dBm</span>}</div></div>
        <div><div className="text-xs text-muted-foreground">Last reading</div><div className="font-medium tabular-nums">{r ? `${fmtDateTime(r.ts)} (${ago(r.ts, now)})` : "No readings received"}</div></div>
        <div className="flex items-center gap-2"><StatusBadge status={st ? stationStatus(snap, st, now, source, online) : "offline"} /><QualityBadge quality={q} /></div>
      </CardContent></Card>

      {dim && <div role="status" className="mb-4 rounded-md border border-warn/40 bg-warn-soft px-3 py-2 text-sm text-navy-900">
        {q === "offline" ? "This station has stopped reporting. The value below is the last reading received and is not current." : "Data is stale — new readings are not arriving on time."}</div>}

      <div className="grid gap-4 lg:grid-cols-[minmax(0,1fr)_2fr]">
        <Card><CardContent className="pt-5">
          <div className="flex items-center gap-2 text-sm text-muted-foreground"><Droplets className="size-4" /> Turbidity cloudiness index</div>
          <div className={`mt-2 text-4xl font-semibold tabular-nums ${dim ? "text-muted-foreground" : "text-navy-900"}`}>{hasTurbidity ? fmtNum(r.turbidity, 1) : "—"}</div>
          <div className="mt-1 text-xs text-muted-foreground">ADC-derived index · not NTU</div>
          {r?.turbidityCondition && <div className="mt-3 inline-flex rounded-full border px-2.5 py-1 text-xs font-medium">{r.turbidityCondition}</div>}
          {r?.turbidityADC !== undefined && <div className="mt-3 space-y-1 text-xs text-muted-foreground"><div>Raw ADC: {fmtNum(r.turbidityADC, 1)}</div>{r.turbidityVoltage !== undefined && <div>Sensor voltage: {fmtNum(r.turbidityVoltage, 3)} V</div>}</div>}
        </CardContent></Card>
        <Card><CardHeader><CardTitle>Live turbidity trend (cloudiness index)</CardTitle></CardHeader><CardContent>
          <TimeSeries data={data} series={[{ key: "turbidity", label: "Cloudiness index", color: "#0FA3A3" }]} thresholds={[{ y: det.turbidity.warn, label: "warning", color: "#C98206" }, { y: det.turbidity.crit, label: "critical", color: "#D9342B" }]} height={250} />
        </CardContent></Card>
      </div>
      <p className="mt-3 text-xs text-muted-foreground">Latest readings update in real time from Firebase Realtime Database. The Cloud Function also stores a downsampled reading in Firestore once per minute.</p>
    </>
  );
}
