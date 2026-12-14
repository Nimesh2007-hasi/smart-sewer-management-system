"use client";

import type { ReactNode } from "react";
import { AuthGate } from "@/components/layout/app-shell";
import { DataProvider } from "@/lib/data/store";

export default function AppLayout({
  children,
}: {
  children: ReactNode;
}) {
  return (
    <AuthGate>
      <DataProvider>
        <main className="min-h-screen w-full">
          {children}
        </main>
      </DataProvider>
    </AuthGate>
  );
}