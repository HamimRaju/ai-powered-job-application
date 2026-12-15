import type { Metadata } from "next";
import Link from "next/link";
import { isSignUpDisabled, type AppNodeEnv } from "@careerpilot/server";
import SignUpForm from "@/components/auth/signup-form";
import { Card, CardDescription, CardTitle } from "@/components/ui/card";
import { APP_NAME, APP_TAGLINE, LOGIN_PATH } from "@/config/app";

export const metadata: Metadata = { title: "Create account" };

export default function SignUpPage() {
  // Single-user registration (D-41): in production the framework-level
  // Better Auth gate already rejects sign-up; this server component also
  // withholds the form. NODE_ENV is server-runtime only (never client input).
  const signUpDisabled = isSignUpDisabled(
    (process.env.NODE_ENV ?? "development") as AppNodeEnv,
  );
  if (signUpDisabled) {
    return (
      <main className="flex min-h-screen items-center justify-center bg-light-background px-lg py-2xl dark:bg-dark-background">
        <div className="w-full max-w-md">
          <div className="mb-xl text-center">
            <p className="font-label text-label-lg uppercase tracking-wide text-light-primary dark:text-dark-primary">
              {APP_NAME}
            </p>
            <h1 className="mt-sm font-display text-display-lg text-light-on-background dark:text-dark-on-background">
              Registration is disabled
            </h1>
            <p className="mt-sm font-body text-body-md text-light-on-surface-variant dark:text-dark-on-surface-variant">
              {APP_TAGLINE}
            </p>
          </div>
          <Card>
            <CardTitle>Private, single-user workspace</CardTitle>
            <CardDescription className="mb-lg mt-sm">
              Public registration is turned off. If you already have an
              account, sign in instead.
            </CardDescription>
            <p className="text-center font-body text-body-sm text-light-on-surface-variant dark:text-dark-on-surface-variant">
              <Link
                href={LOGIN_PATH}
                className="font-medium text-light-primary underline-offset-2 hover:underline dark:text-dark-primary"
              >
                Go to sign in
              </Link>
            </p>
          </Card>
        </div>
      </main>
    );
  }
  return (
    <main className="flex min-h-screen items-center justify-center bg-light-background px-lg py-2xl dark:bg-dark-background">
      <div className="w-full max-w-md">
        <div className="mb-xl text-center">
          <p className="font-label text-label-lg uppercase tracking-wide text-light-primary dark:text-dark-primary">
            {APP_NAME}
          </p>
          <h1 className="mt-sm font-display text-display-lg text-light-on-background dark:text-dark-on-background">
            Create your account
          </h1>
          <p className="mt-sm font-body text-body-md text-light-on-surface-variant dark:text-dark-on-surface-variant">
            {APP_TAGLINE}
          </p>
        </div>
        <Card>
          <CardTitle>Set up your workspace</CardTitle>
          <CardDescription className="mb-lg mt-sm">
            Register with your email and a strong password to get started.
          </CardDescription>
          <SignUpForm />
        </Card>
        <p className="mt-lg text-center font-body text-body-sm text-light-on-surface-variant dark:text-dark-on-surface-variant">
          Already have an account?{" "}
          <Link
            href={LOGIN_PATH}
            className="font-medium text-light-primary underline-offset-2 hover:underline dark:text-dark-primary"
          >
            Sign in
          </Link>
        </p>
      </div>
    </main>
  );
}
