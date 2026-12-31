import React, { Suspense } from "react";
import { connection } from "next/server";
import { AppShell } from "@/components/AppShell";
import { requirePageSession } from "@/lib/session";

async function AuthenticatedGate({ children }: { children: React.ReactNode }) {
  await connection();
  await requirePageSession();
  return <AppShell>{children}</AppShell>;
}

function ShellFallback() {
  return (
    <div className="min-h-screen bg-[var(--mw-bg)] flex items-center justify-center p-6">
      <div className="mw-skeleton flex flex-col items-center gap-3" aria-busy="true">
        <div className="mw-skeleton-bar h-10 w-36" />
        <p className="text-sm text-[var(--mw-text-secondary)]">Verifying MyWave session...</p>
      </div>
    </div>
  );
}

export default function DashboardLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  return (
    <Suspense fallback={<ShellFallback />}>
      <AuthenticatedGate>{children}</AuthenticatedGate>
    </Suspense>
  );
}
