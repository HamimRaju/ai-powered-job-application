import type { Metadata } from "next";
import ProfileManager from "@/components/profile/profile-manager";

export const metadata: Metadata = { title: "Profile" };

export default function ProfilePage() {
  return (
    <main className="mx-auto w-full max-w-4xl px-lg py-2xl lg:px-xl">
      <header className="mb-xl">
        <p className="font-label text-label-lg uppercase tracking-wide text-light-primary dark:text-dark-primary">
          Account
        </p>
        <h1 className="mt-sm font-display text-display-lg text-light-on-background dark:text-dark-on-background">
          Profile & Master CV
        </h1>
        <p className="mt-sm font-body text-body-lg text-light-on-surface-variant dark:text-dark-on-surface-variant">
          Verified information only — this profile is the source for future applications.
        </p>
      </header>
      <ProfileManager />
    </main>
  );
}
