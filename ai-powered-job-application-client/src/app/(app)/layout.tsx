import type { ReactNode } from "react";
import AuthenticatedShell from "@/components/layout/authenticated-shell";

// Session reads stream inside a Suspense boundary (Cache Components).
export const instant = false;

export default function AuthenticatedLayout({
  children,
}: {
  children: ReactNode;
}) {
  return <AuthenticatedShell>{children}</AuthenticatedShell>;
}
