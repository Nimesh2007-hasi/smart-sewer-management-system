
"use client";

import {
  createContext,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from "react";

import type {
  DataQuality,
  DataSource,
  OperatingMode,
  Snapshot,
} from "@/shared/types";

import {
  SimulationEngine,
  type AnomalyKind,
} from "@/lib/simulation/engine";

import { subscribeLive } from "./live-source";
import { liveAcknowledge } from "./live-actions";
import { DATA_MODE } from "@/lib/firebase/client";
import { qualityOf } from "@/lib/utils";
import { useAuth } from "@/lib/auth/auth-context";

export interface Actions {
  acknowledgeAlert(id: string): Promise<void>;

  demo: null | {
    injectAnomaly(stationId: string, kind: AnomalyKind): void;
    clearAnomalies(): void;
    setDeviceOnline(id: string, on: boolean): void;
    setValveFault(on: boolean): void;
    setTankLevel(pct: number): void;
    setOperatingMode(mode: OperatingMode): void;
    state(): {
      valveFault: boolean;
      offline: string[];
    };
  };
}

interface DataCtx {
  snap: Snapshot;
  now: number;
  online: boolean;
  source: DataSource;
  actions: Actions;
  quality(stationId: string): DataQuality;
}

const Ctx = createContext<DataCtx | null>(null);

export const useData = () => {
  const context = useContext(Ctx);

  if (!context) {
    throw new Error("useData outside DataProvider");
  }

  return context;
};

export function DataProvider({
  children,
}: {
  children: ReactNode;
}) {
  const { user } = useAuth();

  const source: DataSource =
    DATA_MODE === "live" ? "live" : "simulated";

  const engine = useRef<SimulationEngine | null>(null);

  const [snap, setSnap] = useState<Snapshot | null>(null);
  const [now, setNow] = useState(0);
  const [online, setOnline] = useState(true);

  const by = user?.name ?? "Unknown";

  // Initialize live or simulated data source
  useEffect(() => {
    setOnline(navigator.onLine);
    setNow(Date.now());

    const handleOnline = () => setOnline(true);
    const handleOffline = () => setOnline(false);

    window.addEventListener("online", handleOnline);
    window.addEventListener("offline", handleOffline);

    const clock = setInterval(() => {
      setNow(Date.now());
    }, 1000);

    let stop: () => void = () => {};

    if (source === "simulated") {
      const simulation = new SimulationEngine();

      engine.current = simulation;
      setSnap(simulation.snapshot());

      const timer = setInterval(() => {
        simulation.tick();
        setSnap(simulation.snapshot());
      }, 2000);

      stop = () => clearInterval(timer);
    } else {
      engine.current = null;
      stop = subscribeLive(setSnap);
    }

    return () => {
      stop();
      clearInterval(clock);

      window.removeEventListener("online", handleOnline);
      window.removeEventListener("offline", handleOffline);
    };
  }, [source]);

  // Application actions
  const actions = useMemo<Actions>(() => {
    const getEngine = () => {
      if (!engine.current) {
        throw new Error("Simulation engine is unavailable");
      }

      return engine.current;
    };

    const refresh = () => {
      if (engine.current) {
        setSnap(engine.current.snapshot());
      }
    };

    if (source === "simulated") {
      return {
        async acknowledgeAlert(id) {
          getEngine().acknowledgeAlert(id, by);
          refresh();
        },

        demo: {
          injectAnomaly: (id, kind) => {
            getEngine().injectAnomaly(id, kind);
            refresh();
          },

          clearAnomalies: () => {
            getEngine().clearAnomalies();
            refresh();
          },

          setDeviceOnline: (id, on) => {
            getEngine().setDeviceOnline(id, on);
            refresh();
          },

          setValveFault: (on) => {
            getEngine().setValveFault(on);
            refresh();
          },

          setTankLevel: (pct) => {
            getEngine().setTankLevel(pct);
            refresh();
          },

          setOperatingMode: (mode) => {
            getEngine().setOperatingMode(mode, by);
            refresh();
          },

          state: () => ({
            valveFault: getEngine().valveFaultOn,
            offline: getEngine().offlineIds,
          }),
        },
      };
    }

    return {
      acknowledgeAlert: (id) => liveAcknowledge(id, by),
      demo: null,
    };
  }, [source, by]);

  // Prepare shared application data
  const value = useMemo<DataCtx | null>(() => {
    if (!snap) return null;

    return {
      snap,
      now,
      online,
      source,
      actions,

      quality: (stationId: string) =>
        qualityOf(
          snap.readings[stationId]?.ts,
          now,
          source,
          online,
          snap.settings.staleAfterSec,
        ),
    };
  }, [snap, now, online, source, actions]);

  if (!value) {
    return (
      <div className="grid min-h-[60vh] place-items-center text-sm text-muted-foreground">
        Connecting to data source…
      </div>
    );
  }

  return (
    <Ctx.Provider value={value}>
      {children}
    </Ctx.Provider>
  );
}
