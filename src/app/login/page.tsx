"use client";
import { useState, type FormEvent } from "react";
import { useRouter } from "next/navigation";
import { Droplets } from "lucide-react";
import { useAuth } from "@/lib/auth/auth-context";
import { Button } from "@/components/ui/button";
import { Input, Label } from "@/components/ui/input";

export default function LoginPage() {
  const { signIn, demo } = useAuth();
  const router = useRouter();
  const [email, setEmail] = useState(""); const [pw, setPw] = useState("");
  const [err, setErr] = useState<string | null>(null); const [busy, setBusy] = useState(false);

  async function submit(e: FormEvent) {
    e.preventDefault(); setErr(null); setBusy(true);
    try { await signIn(email, pw); router.replace("/dashboard"); }
    catch { setErr("Sign-in failed. Check your email and password."); }
    finally { setBusy(false); }
  }
  return (
    <div className="grid min-h-screen place-items-center bg-navy-900 p-4">
      <div className="w-full max-w-sm rounded-xl bg-white p-6 shadow-xl">
        <div className="mb-5 flex items-center gap-3">
          <span className="grid size-10 place-items-center rounded-lg bg-teal"><Droplets className="size-6 text-navy-950" /></span>
          <div><h1 className="text-lg font-semibold text-navy-900">Smart Sewer Management</h1><p className="text-xs text-muted-foreground">Operator and administrator sign-in</p></div>
        </div>
        {demo ? (
          <div className="space-y-3">
            <p className="text-sm text-muted-foreground">This build is running in demo mode with simulated data. Firebase Authentication is enabled once <code className="rounded bg-secondary px-1">NEXT_PUBLIC_DATA_MODE=live</code> and the Firebase keys are set.</p>
            <Button className="w-full" variant="teal" onClick={() => router.push("/dashboard")}>Open the demo</Button>
          </div>
        ) : (
          <form onSubmit={submit} className="space-y-3">
            <div className="space-y-1"><Label htmlFor="email">Email</Label><Input id="email" type="email" autoComplete="username" required value={email} onChange={(e) => setEmail(e.target.value)} /></div>
            <div className="space-y-1"><Label htmlFor="pw">Password</Label><Input id="pw" type="password" autoComplete="current-password" required value={pw} onChange={(e) => setPw(e.target.value)} /></div>
            {err && <p role="alert" className="text-sm text-crit">{err}</p>}
            <Button type="submit" className="w-full" disabled={busy}>{busy ? "Signing in…" : "Sign in"}</Button>
          </form>
        )}
      </div>
    </div>
  );
}
