"use client";

import { Card, CardDescription, CardTitle } from "@/components/ui/card";
import { useIsMobile } from "@/hooks/use-mobile";

type PlaceholderPanelProps = {
  title: string;
  description: string;
  plannedStep: string;
};

/** Intentional empty state for routes whose features are planned, not built. */
export default function PlaceholderPanel({
  title,
  description,
  plannedStep,
}: PlaceholderPanelProps) {
  const isMobile = useIsMobile();

  return (
    <main className="mx-auto w-full max-w-3xl px-lg py-2xl lg:px-xl">
      <header className="mb-xl">
        <h1 className="font-display text-display-lg text-light-on-background dark:text-dark-on-background">
          {title}
        </h1>
        <p className="mt-sm font-body text-body-lg text-light-on-surface-variant dark:text-dark-on-surface-variant">
          {description}
        </p>
      </header>
      <Card>
        <CardTitle>Planned for {plannedStep}</CardTitle>
        <CardDescription className="mt-sm">
          This screen is an intentional placeholder. No data is shown because
          the feature is not implemented yet.
          {isMobile
            ? " Use the menu to return to the dashboard."
            : " Choose a section from the sidebar to continue."}
        </CardDescription>
      </Card>
    </main>
  );
}
