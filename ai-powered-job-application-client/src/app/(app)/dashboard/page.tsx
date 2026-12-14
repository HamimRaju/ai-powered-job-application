import type { Metadata } from "next";
import { LayoutDashboard } from "lucide-react";
import { connection } from "next/server";
import UserMenu from "@/components/layout/user-menu";
import { Card, CardDescription, CardTitle } from "@/components/ui/card";
import { requireUser } from "@/lib/auth/session";

export const metadata: Metadata = { title: "Dashboard" };

// Dynamic: reads the authenticated session.
export const instant = false;

const foundationCards = [
  { title: "Jobs", note: "Collection arrives in Step 3" },
  { title: "Applications", note: "Tracker arrives in Step 3" },
  { title: "Interviews", note: "Pipeline arrives in Step 8" },
  { title: "Follow-ups", note: "Scheduling arrives in Step 6" },
];

export default async function DashboardPage() {
  await connection(); // request-time session read
  const user = await requireUser();

  return (
    <main className="mx-auto w-full max-w-5xl px-lg py-2xl lg:px-xl">
      <header className="mb-xl flex flex-wrap items-start justify-between gap-lg">
        <div>
          <p className="font-label text-label-lg uppercase tracking-wide text-light-primary dark:text-dark-primary">
            Workspace
          </p>
          <h1 className="mt-sm flex items-center gap-sm font-display text-display-lg text-light-on-background dark:text-dark-on-background">
            <LayoutDashboard className="h-6 w-6 text-light-primary dark:text-dark-primary" aria-hidden="true" />
            Dashboard
          </h1>
          <p className="mt-sm font-body text-body-lg text-light-on-surface-variant dark:text-dark-on-surface-variant">
            Signed in as {user.email}.
          </p>
        </div>
        <UserMenu name={user.name} />
      </header>

      <Card className="mb-xl">
        <CardTitle>Project foundation is ready</CardTitle>
        <CardDescription className="mt-sm">
          Authentication, environment validation, MongoDB access and the shared
          shell are in place. Feature pages below are intentional placeholders
          until their implementation steps.
        </CardDescription>
      </Card>

      <section aria-label="Planned dashboard panels" className="grid gap-lg sm:grid-cols-2 lg:grid-cols-4">
        {foundationCards.map((card) => (
          <Card key={card.title} className="p-lg">
            <h2 className="font-title text-title-md text-light-on-surface dark:text-dark-on-surface">
              {card.title}
            </h2>
            <p className="mt-sm font-body text-body-sm text-light-on-surface-variant dark:text-dark-on-surface-variant">
              {card.note}
            </p>
          </Card>
        ))}
      </section>
    </main>
  );
}
