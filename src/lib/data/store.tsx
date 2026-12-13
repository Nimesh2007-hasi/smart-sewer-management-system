"use client";
import { createContext, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import type { DataQuality, DataSource, OperatingMode, Snapshot } from "@/shared/types";
import { SimulationEngine, type AnomalyKind } from "@/lib/simulation/engine";
import { subscribeLive } from "./live-source";
import { liveAcknowledge } from "./live-actions";
import { DATA_MODE } from "@/lib/firebase/client";
import { qualityOf } from "@/lib/utils";
import { useAuth } from "@/lib/auth/auth-context";

export interface Actions {
  acknowledgeAlert(id: string): Promise<void>;
  /** Present only in demo mode. Drives the simulator so alerts, diversion and tank changes can be demonstrated. */
  demo: null | {
    injectAnomaly(stationId: string, kind: AnomalyKind): void;
    clearAnomalies(): void;
    setDeviceOnline(id: string, on: boolean): void;
    setValveFault(on: boolean): void;
    setTankLevel(pct: number): void;
    setOperatingMode(mode: OperatingMode): void;
    state(): { valveFault: boolean; offline: string[] };
  };
}
interface DataCtx { snap: Snapshot; now: number; online: boolean; source: DataSource; actions: Actions; quality(stationId: string): DataQuality }
const Ctx = createContext<DataCtx | null>(null);
export const useData = () => { const c = useContext(Ctx); if (!c) throw new Error("useData outside DataProvider"); return c; };

export function DataProvider({ children }: { children: ReactNode }) {
  const { user } = useAuth();
  const source: DataSource = DATA_MODE === "live" ? "live" : "simulated";
  const engine = useRef<SimulationEngine | null>(null);
  const [snap, setSnap] = useState<Snapshot | null>(null);
  const [now, setNow] = useState(0);
  const [online, setOnline] = useState(true);
  const by = user?.name ?? "Unknown";

  useEffect(() => {
    setOnline(navigator.onLine); setNow(Date.now());
    const up = () => setOnline(true); const down = () => setOnline(false);
    window.addEventListener("online", up); window.addEventListener("offline", down);
    const clock = setInterval(() => setNow(Date.now()), 1000);
    let stop = () => {};
    if (source === "simulated") {
      const e = new SimulationEngine(); engine.current = e; setSnap(e.snapshot());
      const t = setInterval(() => { e.tick(); setSnap(e.snapshot()); }, 2000);
      stop = () => clearInterval(t);
    } else {
      stop = subscribeLive(setSnap);
    }
    return () => { stop(); clearInterval(clock); window.removeEventListener("online", up); window.removeEventListener("offline", down); };
  }, [source]);

  const actions = useMemo<Actions>(() => {
    const e = () => engine.current!;
    const refresh = () => { if (engine.current) setSnap(engine.current.snapshot()); };
    if (source === "simulated") {
      return {
        async acknowledgeAlert(id) { e().acknowledgeAlert(id, by); refresh(); },
        demo: {
          injectAnomaly: (id, k) => { e().injectAnomaly(id, k); refresh(); },
          clearAnomalies: () => { e().clearAnomalies(); refresh(); },
          setDeviceOnline: (id, on) => { e().setDeviceOnline(id, on); refresh(); },
          setValveFault: (on) => { e().setValveFault(on); refresh(); },
          setTankLevel: (p) => { e().setTankLevel(p); refresh(); },
          setOperatingMode: (m) => { e().setOperatingMode(m, by); refresh(); },
          state: () => ({ valveFault: e().valveFaultOn, offline: e().offlineIds }),
        },
      };
    }
    return { acknowledgeAlert: (id) => liveAcknowledge(id, by), demo: null };
  }, [source, by]);

  const value = useMemo(() => snap ? ({
    snap, now, online, source, actions,
    quality: (id: string) => qualityOf(snap.readings[id]?.ts, now, source, online, snap.settings.staleAfterSec),
  }) : null, [snap, now, online, source, actions]);

  if (!value) return <div className="grid min-h-[60vh] place-items-center text-sm text-muted-foreground">Connecting to data source…</div>;
  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}
