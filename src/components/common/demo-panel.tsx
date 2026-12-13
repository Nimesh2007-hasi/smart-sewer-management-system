"use client";
import { useState } from "react";
import { FlaskConical } from "lucide-react";
import { useData } from "@/lib/data/store";
import { useAuth } from "@/lib/auth/auth-context";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Select, Switch } from "@/components/ui/input";

/** Demo-only scenario controls. Not rendered in live mode. */
export function DemoPanel() {
  const { snap, actions } = useData();
  const { can } = useAuth();
  const [stationId, setStationId] = useState("ST-03");
  const d = actions.demo;
  if (!d) return null;
  const st = d.state(); const off = st.offline.includes(snap.stations.find((s) => s.id === stationId)!.deviceId);
  const dis = !can.control;
  return (
    <Card className="mb-4 border-blue/30">
      <CardHeader><CardTitle className="flex items-center gap-1.5"><FlaskConical className="size-4 text-blue" />Demo scenarios</CardTitle>
        <CardDescription>Inject simulated conditions to watch detection, alerts, the dashboard and the automatic gate react. Nothing physical is ever actuated.</CardDescription></CardHeader>
      <CardContent className="space-y-3">
        <div className="flex flex-wrap items-center gap-2">
          <Select aria-label="Station for scenario" value={stationId} onChange={(e) => setStationId(e.target.value)}>{snap.stations.map((s) => <option key={s.id} value={s.id}>{s.id} — {s.name}</option>)}</Select>
          <Button size="sm" variant="outline" disabled={dis} onClick={() => d.injectAnomaly(stationId, "ph-low")}>Acidic pH drop</Button>
          <Button size="sm" variant="outline" disabled={dis} onClick={() => d.injectAnomaly(stationId, "ph-high")}>Alkaline pH rise</Button>
          <Button size="sm" variant="outline" disabled={dis} onClick={() => d.injectAnomaly(stationId, "turbidity")}>Turbidity surge</Button>
          <Button size="sm" variant="outline" disabled={dis} onClick={() => d.injectAnomaly(stationId, "ec")}>EC / TDS surge</Button>
          <Button size="sm" variant="outline" disabled={dis} onClick={() => d.injectAnomaly(stationId, "temp")}>High temperature</Button>
          <Button size="sm" variant="secondary" disabled={dis} onClick={() => d.clearAnomalies()}>Clear scenarios</Button>
        </div>
        <div className="flex flex-wrap items-center gap-x-6 gap-y-2 text-sm">
          <label className="flex items-center gap-2">Automatic diversion<Switch label="Automatic diversion" checked={snap.settings.operatingMode === "auto"} disabled={dis} onCheckedChange={(on) => d.setOperatingMode(on ? "auto" : "manual")} /></label>
          <Button size="sm" variant="outline" disabled={dis} onClick={() => d.setDeviceOnline(snap.stations.find((s) => s.id === stationId)!.deviceId, off)}>{off ? "Reconnect" : "Simulate comms loss at"} {stationId}</Button>
          <Button size="sm" variant="outline" disabled={dis} onClick={() => d.setValveFault(!st.valveFault)}>{st.valveFault ? "Restore gate feedback" : "Make gate fail to confirm"}</Button>
          <span className="flex items-center gap-1.5">Tank level:{[20, 75, 90, 94].map((p) => <Button key={p} size="sm" variant="outline" disabled={dis} onClick={() => d.setTankLevel(p)}>{p}%</Button>)}</span>
        </div>
        {dis && <p className="text-xs text-muted-foreground">Switch the demo role (top bar) to operator or administrator to use these controls.</p>}
      </CardContent>
    </Card>
  );
}
