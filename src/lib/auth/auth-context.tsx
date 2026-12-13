"use client";
import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from "react";
import { onAuthStateChanged, signInWithEmailAndPassword, signOut as fbSignOut } from "firebase/auth";
import type { Role } from "@/shared/types";
import { DATA_MODE, getAuthClient } from "@/lib/firebase/client";

export interface AuthUser { uid: string; email: string; name: string; role: Role | null }
interface AuthCtx {
  user: AuthUser | null;
  loading: boolean;
  demo: boolean;
  /** UI hints only. Real enforcement is in Cloud Functions + Security Rules. */
  can: { control: boolean; admin: boolean };
  signIn(email: string, password: string): Promise<void>;
  signOut(): Promise<void>;
  setDemoRole(r: Role): void;
}
const Ctx = createContext<AuthCtx | null>(null);
export const useAuth = () => { const c = useContext(Ctx); if (!c) throw new Error("useAuth outside AuthProvider"); return c; };

export function AuthProvider({ children }: { children: ReactNode }) {
  const demo = DATA_MODE === "demo";
  const [user, setUser] = useState<AuthUser | null>(demo ? { uid: "demo", email: "demo@local", name: "Demo user", role: "operator" } : null);
  const [loading, setLoading] = useState(!demo);

  useEffect(() => {
    if (demo) return;
    const auth = getAuthClient();
    if (!auth) { setLoading(false); return; }
    return onAuthStateChanged(auth, async (u) => {
      if (!u) { setUser(null); setLoading(false); return; }
      const tok = await u.getIdTokenResult(true); // force refresh so role changes apply
      setUser({ uid: u.uid, email: u.email ?? "", name: u.displayName ?? u.email ?? "User", role: (tok.claims.role as Role) ?? null });
      setLoading(false);
    });
  }, [demo]);

  const signIn = useCallback(async (email: string, password: string) => {
    const auth = getAuthClient(); if (!auth) throw new Error("Firebase is not configured.");
    await signInWithEmailAndPassword(auth, email, password);
  }, []);
  const signOut = useCallback(async () => { const a = getAuthClient(); if (a) await fbSignOut(a); }, []);
  const setDemoRole = useCallback((role: Role) => setUser((u) => (u ? { ...u, role, name: `Demo ${role}` } : u)), []);

  const can = useMemo(() => ({ control: user?.role === "admin" || user?.role === "operator", admin: user?.role === "admin" }), [user]);
  const value = useMemo(() => ({ user, loading, demo, can, signIn, signOut, setDemoRole }), [user, loading, demo, can, signIn, signOut, setDemoRole]);
  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}
