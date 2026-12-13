"use client";
import { useMemo, useState } from "react";
import { BellRing, Check, Search } from "lucide-react";
import { useData } from "@/lib/data/store";
import { useAuth } from "@/lib/auth/auth-context";
import { enablePush } from "@/lib/firebase/messaging";
import type { AlertStatus, Severity } from "@/shared/types";
import { ago, cn, fmtDateTime } from "@/lib/utils";
import { Card } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input, Select } from "@/components/ui/input";
import { Empty, PageHeader, SeverityBadge } from "@/components/common/status";
import { DemoPanel } from "@/components/common/demo-panel";

export default function AlertsPage() {
  const { snap, now, actions, source } = useData();
  const { can, user } = useAuth();
  const [sev, setSev] = useState<Severity | "all">("all"); const [stat, setStat] = useState<AlertStatus | "open" | "all">("open"); const [q, setQ] = useState("");
  const [msg, setMsg] = useState<string | null>(null); const [exp, setExp] = useState<string | null>(null);
  const rows = useMemo(() => snap.alerts.filter((a) =>
    (sev === "all" || a.severity === sev) && (stat === "all" || (stat === "open" ? a.status !== "resolved" : a.status === stat)) &&
    (!q || `${a.title} ${a.stationName} ${a.detail} ${a.id}`.toLowerCase().includes(q.toLowerCase()))), [snap.alerts, sev, stat, q]);
  const count = (s: Severity) => snap.alerts.filter((a) => a.status !== "resolved" && a.severity === s).length;

  return (
    <>
      <PageHeader title="Alerts" description="Critical alerts, warnings and notifications, with history and acknowledgement."
        actions={<Button variant="outline" size="sm" onClick={async () => setMsg(source === "live" && user ? (await enablePush(user.uid)).message : "Push notifications are available in live mode (Firebase Cloud Messaging).")}><BellRing />Enable push notifications</Button>} />
      <DemoPanel />
      {msg && <p role="status" className="mb-3 rounded-md bg-secondary px-3 py-2 text-sm">{msg}</p>}
      <div className="mb-4 flex flex-wrap items-center gap-2">
        <div className="relative min-w-[200px] flex-1 sm:max-w-xs"><Search className="absolute left-2.5 top-2.5 size-4 text-muted-foreground" /><Input aria-label="Search alerts" className="pl-8" placeholder="Search station, title, ID" value={q} onChange={(e) => setQ(e.target.value)} /></div>
        <Select aria-label="Severity" value={sev} onChange={(e) => setSev(e.target.value as never)}><option value="all">All severities</option><option value="critical">Critical ({count("critical")})</option><option value="warning">Warning ({count("warning")})</option><option value="info">Info</option></Select>
        <Select aria-label="Status" value={stat} onChange={(e) => setStat(e.target.value as never)}><option value="open">Open</option><option value="active">Unacknowledged</option><option value="acknowledged">Acknowledged</option><option value="resolved">Resolved (history)</option><option value="all">All</option></Select>
      </div>
      <Card className="divide-y">
        {rows.length === 0 && <Empty title="No alerts match" hint="Try changing the filters." />}
        {rows.map((a) => (
          <div key={a.id} className={cn("p-4", a.status === "resolved" && "opacity-70")}>
            <div className="flex flex-wrap items-center gap-2">
              <SeverityBadge severity={a.severity} />
              <Badge tone={a.status === "active" ? "crit" : a.status === "acknowledged" ? "warn" : "ok"} className="capitalize">{a.status}</Badge>
              <span className="text-xs text-muted-foreground">{a.id} · {a.kind}</span>
              <span className="ml-auto text-xs text-muted-foreground" title={fmtDateTime(a.ts)}>{ago(a.ts, now)}</span>
            </div>
            <div className="mt-1.5 font-medium text-navy-900">{a.title} <span className="font-normal text-muted-foreground">— {a.stationName}</span></div>
            <p className="text-sm text-muted-foreground">{a.detail}</p>
            <div className="mt-2 flex flex-wrap items-center gap-2">
              <Button size="sm" variant="ghost" onClick={() => setExp(exp === a.id ? null : a.id)}>{exp === a.id ? "Hide details" : "Details"}</Button>
              {a.status === "active" && <Button size="sm" variant="outline" disabled={!can.control} onClick={() => actions.acknowledgeAlert(a.id)}><Check />Acknowledge</Button>}
              {a.acknowledgedBy && <span className="text-xs text-muted-foreground">Acknowledged by {a.acknowledgedBy}{a.acknowledgedAt ? ` · ${ago(a.acknowledgedAt, now)}` : ""}</span>}
            </div>
            {exp === a.id && (
              <div className="mt-2 grid gap-3 rounded-md bg-secondary/60 p-3 text-sm sm:grid-cols-2">
                <div><div className="text-xs font-medium text-muted-foreground">Sensor values at detection</div>
                  <div className="mt-1 flex flex-wrap gap-x-4 gap-y-1 tabular-nums">{Object.entries(a.values).length ? Object.entries(a.values).map(([k, v]) => <span key={k}><span className="text-muted-foreground">{k}</span> {v}</span>) : "—"}</div></div>
                <div><div className="text-xs font-medium text-muted-foreground">Recommended investigation</div><div className="mt-1">{a.recommendation}</div></div>
              </div>)}
          </div>))}
      </Card>
    </>
  );
}
