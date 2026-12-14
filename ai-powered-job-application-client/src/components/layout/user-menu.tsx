"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import { authClient } from "@/lib/auth-client";
import { Button } from "@/components/ui/button";

/** Single-session owner menu: explicit sign-out with safe redirect. */
export default function UserMenu({ name }: { name: string }) {
  const router = useRouter();
  const [isSigningOut, setIsSigningOut] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function signOut() {
    setIsSigningOut(true);
    setError(null);
    try {
      await authClient.signOut();
      router.replace("/login");
      router.refresh();
    } catch {
      setError("Could not sign out. Please try again.");
      setIsSigningOut(false);
    }
  }

  return (
    <div className="flex items-center gap-md">
      <span className="font-body text-body-sm text-light-on-surface-variant dark:text-dark-on-surface-variant">
        {name}
      </span>
      <Button
        type="button"
        variant="outline"
        size="sm"
        onClick={signOut}
        disabled={isSigningOut}
      >
        {isSigningOut ? "Signing out…" : "Sign out"}
      </Button>
      {error ? (
        <span role="alert" className="font-body text-body-sm text-light-error dark:text-dark-error">
          {error}
        </span>
      ) : null}
    </div>
  );
}
