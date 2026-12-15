import type { Metadata } from "next";
import Link from "next/link";
import { isSignUpDisabled, type AppNodeEnv } from "@careerpilot/server";
import LoginForm from "@/components/auth/login-form";
import { Card, CardDescription, CardTitle } from "@/components/ui/card";
import { APP_NAME, APP_TAGLINE, SIGNUP_PATH } from "@/config/app";

export const metadata: Metadata = { title: "Sign in" };

export default function LoginPage() {
  // Hide the sign-up link in production (D-41). The authoritative control
  // is the Better Auth server-side gate; this only avoids a dead-end link.
  const signUpDisabled = isSignUpDisabled(
    (process.env.NODE_ENV ?? "development") as AppNodeEnv,
  );
  return (
    <main className="flex min-h-screen items-center justify-center bg-light-background px-lg py-2xl dark:bg-dark-background">
      <div className="w-full max-w-md">
        <div className="mb-xl text-center">
          <p className="font-label text-label-lg uppercase tracking-wide text-light-primary dark:text-dark-primary">
            {APP_NAME}
          </p>
          <h1 className="mt-sm font-display text-display-lg text-light-on-background dark:text-dark-on-background">
            Welcome back
          </h1>
          <p className="mt-sm font-body text-body-md text-light-on-surface-variant dark:text-dark-on-surface-variant">
            {APP_TAGLINE}
          </p>
        </div>
        <Card>
          <CardTitle>Sign in to your workspace</CardTitle>
          <CardDescription className="mb-lg mt-sm">
            Sign in with your email and password to continue.
          </CardDescription>
          <LoginForm />
        </Card>
        {signUpDisabled ? null : (
          <p className="mt-lg text-center font-body text-body-sm text-light-on-surface-variant dark:text-dark-on-surface-variant">
            Don&apos;t have an account?{" "}
            <Link
              href={SIGNUP_PATH}
              className="font-medium text-light-primary underline-offset-2 hover:underline dark:text-dark-primary"
            >
              Create one
            </Link>
          </p>
        )}
      </div>
    </main>
  );
}
