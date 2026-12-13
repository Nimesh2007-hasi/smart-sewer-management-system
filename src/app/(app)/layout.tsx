"use client";
import type { ReactNode } from "react";
import { AppShell, AuthGate } from "@/components/layout/app-shell";
import { DataProvider } from "@/lib/data/store";

export default function AppLayout({ children }: { children: ReactNode }) {
  return (
    <AuthGate>
      <DataProvider>
        <AppShell>{children}</AppShell>
      </DataProvider>
    </AuthGate>
  );
}
