import type { ReactNode } from "react";
import { AlertTriangle, CheckCircle2, FlaskConical, Info, OctagonAlert, Radio, WifiOff, Clock } from "lucide-react";
import type { DataQuality, Severity, StationStatus } from "@/shared/types";
import type { Tone } from "@/lib/derive";
import { Badge } from "@/components/ui/badge";
import { cn } from "@/lib/utils";

export const TONE_TEXT: Record<Tone, string> = { ok: "text-ok", warn: "text-warn", crit: "text-crit", info: "text-blue", neutral: "text-navy-900" };
export const TONE_BG: Record<Tone, string> = { ok: "bg-ok", warn: "bg-warn", crit: "bg-crit", info: "bg-blue", neutral: "bg-slate-400" };

export function SeverityBadge({ severity }: { severity: Severity }) {
  const m = { critical: ["crit", OctagonAlert, "Critical"], warning: ["warn", AlertTriangle, "Warning"], info: ["info", Info, "Info"] } as const;
  const [tone, Icon, label] = m[severity];
  return <Badge tone={tone}><Icon className="size-3" />{label}</Badge>;
}

export function StatusBadge({ status }: { status: StationStatus }) {
  const m = { normal: ["ok", "Normal"], warning: ["warn", "Warning"], critical: ["crit", "Critical"], offline: ["neutral", "Offline"] } as const;
  return <Badge tone={m[status][0]}><span className={cn("size-1.5 rounded-full", TONE_BG[m[status][0]])} />{m[status][1]}</Badge>;
}

/** Tells the viewer whether a number is live, simulated, stale or from an offline station. Never hide this. */
export function QualityBadge({ quality }: { quality: DataQuality }) {
  const m = {
    live: ["ok", Radio, "Live"], simulated: ["info", FlaskConical, "Simulated"],
    stale: ["warn", Clock, "Stale"], offline: ["neutral", WifiOff, "No data"],
  } as const;
  const [tone, Icon, label] = m[quality];
  return <Badge tone={tone}><Icon className="size-3" />{label}</Badge>;
}

export function PageHeader({ title, description, actions }: { title: string; description?: string; actions?: ReactNode }) {
  return (
    <div className="mb-5 flex flex-wrap items-end justify-between gap-3">
      <div>
        <h1 className="text-xl font-semibold tracking-tight text-navy-900 sm:text-2xl">{title}</h1>
        {description && <p className="mt-1 max-w-2xl text-sm text-muted-foreground">{description}</p>}
      </div>
      {actions && <div className="flex flex-wrap items-center gap-2">{actions}</div>}
    </div>
  );
}

export function Stat({ label, value, unit, tone = "neutral", hint, icon }: { label: string; value: ReactNode; unit?: string; tone?: Tone; hint?: ReactNode; icon?: ReactNode }) {
  return (
    <div className="rounded-lg border border-border bg-card p-4">
      <div className="flex items-center justify-between text-xs font-medium text-muted-foreground">{label}{icon}</div>
      <div className={cn("mt-1.5 text-2xl font-semibold tabular-nums leading-none", TONE_TEXT[tone])}>
        {value}{unit && <span className="ml-1 text-sm font-normal text-muted-foreground">{unit}</span>}
      </div>
      {hint && <div className="mt-1.5 text-xs text-muted-foreground">{hint}</div>}
    </div>
  );
}

export function DemoNotice({ children }: { children: ReactNode }) {
  return (
    <div className="mb-4 flex items-start gap-2 rounded-md border border-blue/30 bg-blue-soft px-3 py-2 text-sm text-navy-800">
      <FlaskConical className="mt-0.5 size-4 shrink-0 text-blue" /><div>{children}</div>
    </div>
  );
}

export function Empty({ icon, title, hint }: { icon?: ReactNode; title: string; hint?: string }) {
  return (
    <div className="flex flex-col items-center gap-1 py-8 text-center text-sm text-muted-foreground">
      {icon ?? <CheckCircle2 className="size-6 text-ok" />}
      <div className="font-medium text-navy-900">{title}</div>{hint && <div>{hint}</div>}
    </div>
  );
}
