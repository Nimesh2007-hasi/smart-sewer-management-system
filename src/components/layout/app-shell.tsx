"use client";
import { useEffect, useState, type ReactNode } from "react";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { Download, Droplets, FlaskConical, LogOut, Menu, Radio, ShieldAlert, Wifi, WifiOff, X } from "lucide-react";
import { NAV } from "./nav";
import { useAuth } from "@/lib/auth/auth-context";
import { useData } from "@/lib/data/store";
import { cn } from "@/lib/utils";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Select } from "@/components/ui/input";
import type { Role } from "@/shared/types";
import { MISCONFIGURED_LIVE } from "@/lib/firebase/client";

/** Blocks the app until the user is signed in (live mode). Server-side rules still enforce access. */
export function AuthGate({ children }: { children: ReactNode }) {
  const { user, loading, demo } = useAuth();
  const router = useRouter();
  useEffect(() => { if (!demo && !loading && !user) router.replace("/login"); }, [demo, loading, user, router]);
  if (loading || (!demo && !user)) return <div className="grid min-h-screen place-items-center text-sm text-muted-foreground">Checking sign-in…</div>;
  if (!user?.role) {
    return (
      <div className="grid min-h-screen place-items-center p-6">
        <div className="max-w-md rounded-lg border bg-white p-6 text-center">
          <ShieldAlert className="mx-auto mb-2 size-8 text-warn" />
          <h1 className="text-lg font-semibold">Access pending</h1>
          <p className="mt-1 text-sm text-muted-foreground">You are signed in as {user?.email}, but no role has been assigned. Ask an administrator to grant you the operator or viewer role, then sign in again.</p>
        </div>
      </div>
    );
  }
  return <>{children}</>;
}

export function AppShell({ children }: { children: ReactNode }) {
  const pathname = usePathname();
  const { user, demo, signOut, setDemoRole } = useAuth();
  const { snap, online, source, now } = useData();
  const [open, setOpen] = useState(false);
  const [installEvt, setInstallEvt] = useState<Event & { prompt?: () => Promise<void> } | null>(null);
  useEffect(() => { setOpen(false); }, [pathname]);
  useEffect(() => {
    const h = (e: Event) => { e.preventDefault(); setInstallEvt(e as never); };
    window.addEventListener("beforeinstallprompt", h);
    return () => window.removeEventListener("beforeinstallprompt", h);
  }, []);
  const activeAlerts = snap.alerts.filter((a) => a.status === "active").length;
  const critical = snap.alerts.some((a) => a.status === "active" && a.severity === "critical");

  const sidebar = (
    <nav className="flex h-full flex-col bg-navy-900 text-white" aria-label="Main">
      <div className="flex items-center gap-2.5 px-4 py-5">
        <span className="grid size-9 place-items-center rounded-lg bg-teal"><Droplets className="size-5 text-navy-950" /></span>
        <div className="leading-tight"><div className="text-sm font-semibold">Smart Sewer</div><div className="text-xs text-white/60">Management System</div></div>
      </div>
      <ul className="flex-1 space-y-0.5 overflow-y-auto px-2">
        {NAV.map(({ href, label, icon: Icon }) => {
          const active = pathname === href || pathname.startsWith(href + "/");
          return (
            <li key={href}>
              <Link href={href} aria-current={active ? "page" : undefined}
                className={cn("flex items-center gap-3 rounded-md px-3 py-2 text-sm transition-colors", active ? "bg-navy-700 font-medium text-white shadow-[inset_3px_0_0_#0FA3A3]" : "text-white/75 hover:bg-navy-800 hover:text-white")}>
                <Icon className="size-4" />{label}
                {href === "/alerts" && activeAlerts > 0 && <span className={cn("ml-auto rounded-full px-1.5 text-xs font-semibold tabular-nums", critical ? "bg-crit" : "bg-warn")}>{activeAlerts}</span>}
              </Link>
            </li>
          );
        })}
      </ul>
      <div className="border-t border-white/10 p-3 text-xs text-white/60">
        {demo ? "Demo build · simulated data" : "Connected to Firebase"}
      </div>
    </nav>
  );

  return (
    <div className="min-h-screen lg:grid lg:grid-cols-[15rem_1fr]">
      <aside className="sticky top-0 hidden h-screen lg:block">{sidebar}</aside>
      {open && (
        <div className="fixed inset-0 z-40 lg:hidden">
          <button className="absolute inset-0 bg-navy-950/60" aria-label="Close menu" onClick={() => setOpen(false)} />
          <div className="absolute inset-y-0 left-0 w-64 shadow-xl">{sidebar}</div>
        </div>
      )}
      <div className="min-w-0">
        <header className="sticky top-0 z-30 flex items-center gap-2 border-b border-border bg-white/90 px-3 py-2 backdrop-blur sm:px-5">
          <Button variant="ghost" size="icon" className="lg:hidden" onClick={() => setOpen((v) => !v)} aria-label="Open menu">{open ? <X /> : <Menu />}</Button>
          <div className="flex flex-1 flex-wrap items-center gap-2">
            {source === "simulated"
              ? <Badge tone="info"><FlaskConical className="size-3" />Demo · simulated data · no physical actuation</Badge>
              : <Badge tone="ok"><Radio className="live-dot size-3" />Live data</Badge>}
            {!online && <Badge tone="crit"><WifiOff className="size-3" />Offline — values below are not live</Badge>}
            {online && <Badge tone="neutral"><Wifi className="size-3" />Online</Badge>}
            {MISCONFIGURED_LIVE && <Badge tone="warn">Live mode requested but Firebase env vars are missing</Badge>}
          </div>
          {installEvt && <Button size="sm" variant="outline" onClick={async () => { await installEvt.prompt?.(); setInstallEvt(null); }}><Download />Install app</Button>}
          <div className="flex items-center gap-2 pl-2">
            {demo ? (
              <Select aria-label="Demo role" value={user?.role ?? "operator"} onChange={(e) => setDemoRole(e.target.value as Role)} className="h-8 text-xs">
                <option value="admin">Demo: administrator</option><option value="operator">Demo: operator</option><option value="viewer">Demo: viewer</option>
              </Select>
            ) : (
              <>
                <div className="hidden text-right text-xs leading-tight sm:block"><div className="font-medium">{user?.name}</div><div className="capitalize text-muted-foreground">{user?.role}</div></div>
                <Button variant="ghost" size="icon" onClick={signOut} aria-label="Sign out"><LogOut /></Button>
              </>
            )}
          </div>
        </header>
        <main className="mx-auto max-w-[1400px] p-3 sm:p-5" data-now={now}>{children}</main>
      </div>
    </div>
  );
}
