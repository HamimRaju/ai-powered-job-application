import type { ReactNode } from "react";
import AuthenticatedShell from "@/components/layout/authenticated-shell";

// Session read is request-time: keep this route blocking under Cache Components.
export const instant = false;

export default function Layout({ children }: { children: ReactNode }) {
  return <AuthenticatedShell>{children}</AuthenticatedShell>;
}
