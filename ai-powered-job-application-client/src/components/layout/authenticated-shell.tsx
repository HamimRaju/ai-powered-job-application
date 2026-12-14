import { connection } from "next/server";
import { Suspense, type ReactNode } from "react";
import AppShell from "@/components/app-shell";
import { requireUser } from "@/lib/auth/session";

async function AuthGate({ children }: { children: ReactNode }) {
  // Stop prerendering: the session check is request-specific.
  await connection();
  await requireUser(); // authoritative server-side session check
  return children;
}

/**
 * Shared protected wrapper. With Cache Components, session reads must sit
 * behind a Suspense boundary so the shell can prerender while the authorized
 * content streams in at request time.
 */
export default function AuthenticatedShell({
  children,
}: {
  children: ReactNode;
}) {
  return (
    <AppShell>
      <Suspense fallback={<main className="mx-auto w-full max-w-5xl px-lg py-2xl"><p className="font-body text-body-md text-light-on-surface-variant dark:text-dark-on-surface-variant">Loading your workspace…</p></main>}>
        <AuthGate>{children}</AuthGate>
      </Suspense>
    </AppShell>
  );
}
