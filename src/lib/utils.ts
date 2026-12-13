import { clsx, type ClassValue } from "clsx";
import { twMerge } from "tailwind-merge";
import type { DataQuality, DataSource } from "@/shared/types";

export const cn = (...i: ClassValue[]) => twMerge(clsx(i));

export const fmtNum = (v: number | undefined, d = 1) => (v === undefined || !Number.isFinite(v) ? "—" : v.toFixed(d));
export const fmtInt = (v: number | undefined) => (v === undefined || !Number.isFinite(v) ? "—" : Math.round(v).toLocaleString("en-US"));
export const fmtTime = (ts: number) => new Date(ts).toLocaleTimeString("en-GB", { hour12: false });
export const fmtDateTime = (ts: number) =>
  new Date(ts).toLocaleString("en-GB", { day: "2-digit", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit", hour12: false });
export const fmtDate = (ts: number) => new Date(ts).toLocaleDateString("en-GB", { day: "2-digit", month: "short", year: "numeric" });

export function ago(ts: number | undefined, now: number): string {
  if (!ts) return "never";
  const s = Math.max(0, Math.round((now - ts) / 1000));
  if (s < 5) return "just now";
  if (s < 60) return `${s}s ago`;
  if (s < 3600) return `${Math.floor(s / 60)}m ago`;
  if (s < 86400) return `${Math.floor(s / 3600)}h ago`;
  return `${Math.floor(s / 86400)}d ago`;
}

/**
 * Decides whether a reading may be shown as "live". Old values are never presented as current:
 *  - client offline            -> stale
 *  - older than staleAfter     -> stale
 *  - older than 4 x staleAfter -> offline
 */
export function qualityOf(ts: number | undefined, now: number, source: DataSource, clientOnline: boolean, staleAfterSec: number): DataQuality {
  if (!ts) return "offline";
  const age = (now - ts) / 1000;
  if (age > staleAfterSec * 4) return "offline";
  if (!clientOnline || age > staleAfterSec) return "stale";
  return source === "simulated" ? "simulated" : "live";
}
