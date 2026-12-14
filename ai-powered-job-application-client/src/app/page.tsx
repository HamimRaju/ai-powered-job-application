import Overview from "../components/overview";
import AuthenticatedShell from "@/components/layout/authenticated-shell";

// The former public overview is now behind the authenticated shell.
export const instant = false;

export default function Home() {
  return (
    <AuthenticatedShell>
      <Overview />
    </AuthenticatedShell>
  );
}
