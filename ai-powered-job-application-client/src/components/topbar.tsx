'use client';

import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { useCallback, useEffect, useState } from "react";
import type { FollowupViewDto } from "@careerpilot/server/contracts";
import { ArrowLeftIcon, BellIcon, PlusIcon, SearchIcon } from "./icons";
import { openSearchDialog } from "./search-dialog";
import { authClient } from "@/lib/auth-client";
import { fetchFollowUps } from "@/lib/followups";
import { formatShortDate } from "@/lib/format";
import {
  isApplicationDetailPath,
  isFollowupComposerPath,
  isJobDetailPath,
  isRecruiterDetailPath,
  isStudioPath,
} from "./nav-items";
import { MobileMenuButton } from "./mobile-nav";
import { apiFetch } from "../lib/api";
import { fetchGmailSyncStatus } from "../lib/gmail";
import { getJobDetail } from "../lib/job-details";
import { getApplicationDetail } from "../lib/applications";

/** Reminder states that need the user's attention in the notifications menu. */
const ACTIONABLE_REMINDER_STATES = new Set([
  "due",
  "draft_ready",
  "generating",
  "active",
]);

function initialsOf(name: string | null | undefined, email: string | null | undefined): string {
  const source = (name ?? email ?? "").trim();
  if (!source) return "?";
  const parts = source.split(/\s+/).filter(Boolean);
  if (parts.length >= 2) return `${parts[0][0]}${parts[1][0]}`.toUpperCase();
  return source.slice(0, 2).toUpperCase();
}

/** Contextual sticky header for the Add Job flow (replaces the default header). */
function AddJobHeader() {
  return (
    <header className="sticky top-0 z-20 h-12 px-lg lg:px-xl bg-light-surface-container-lowest dark:bg-dark-surface-container-low border-b border-light-outline-variant dark:border-dark-outline-variant flex items-center justify-between">
      {/* Mobile: back / title / save */}
      <div className="flex lg:hidden items-center justify-between w-full">
        <Link
          href="/my-jobs"
          className="inline-flex items-center gap-xs rounded text-light-on-surface-variant dark:text-dark-on-surface-variant hover:text-light-on-surface dark:hover:text-dark-on-surface focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-light-primary transition-colors duration-state-change"
        >
          <ArrowLeftIcon className="w-4 h-4" />
          <span className="font-label text-label-md">My Jobs</span>
        </Link>
        <span className="font-title text-title-md text-light-on-surface dark:text-dark-on-surface">
          Add Job
        </span>
        <button
          type="submit"
          form="add-job-form"
          className="text-label-md font-label text-light-primary dark:text-dark-primary rounded hover:opacity-90 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-light-primary transition-opacity duration-state-change"
        >
          Save
        </button>
      </div>

      {/* Desktop: breadcrumb / cancel */}
      <div className="hidden lg:flex items-center justify-between w-full">
        <nav aria-label="Breadcrumb" className="flex items-center gap-sm">
          <Link
            href="/my-jobs"
            className="font-body text-body-sm text-light-on-surface-variant dark:text-dark-on-surface-variant hover:text-light-on-surface dark:hover:text-dark-on-surface focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-light-primary rounded"
          >
            My Jobs
          </Link>
          <span
            className="text-light-on-surface-variant dark:text-dark-on-surface-variant"
            aria-hidden="true"
          >
            /
          </span>
          <span className="font-label text-label-lg text-light-on-surface dark:text-dark-on-surface">
            Add Job
          </span>
        </nav>
        <Link
          href="/my-jobs"
          className="inline-flex items-center h-8 px-md rounded text-light-on-surface-variant dark:text-dark-on-surface-variant hover:bg-light-surface-container-low dark:hover:bg-dark-surface-container focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-light-primary transition-colors duration-state-change"
        >
          <span className="font-label text-label-lg">Cancel</span>
        </Link>
      </div>
    </header>
  );
}

/** Contextual sticky header for a job detail screen (replaces the default header). */
function JobDetailHeader({ jobId }: { jobId: string }) {
  const job = getJobDetail(jobId);
  const label = job ? `${job.company} — ${job.title}` : "Job detail";

  return (
    <header className="sticky top-0 z-20 h-12 px-lg lg:px-xl bg-light-surface-container-lowest dark:bg-dark-surface-container-low border-b border-light-outline-variant dark:border-dark-outline-variant flex items-center justify-between gap-sm lg:gap-lg">
      <div className="flex items-center gap-sm min-w-0">
        <Link
          href="/my-jobs"
          className="inline-flex lg:hidden items-center gap-xs rounded text-light-on-surface-variant dark:text-dark-on-surface-variant hover:text-light-on-surface dark:hover:text-dark-on-surface focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-light-primary transition-colors duration-state-change"
        >
          <ArrowLeftIcon className="w-4 h-4" />
          <span className="font-label text-label-md">My Jobs</span>
        </Link>

        <nav aria-label="Breadcrumb" className="hidden lg:flex items-center gap-sm min-w-0">
          <Link
            href="/my-jobs"
            className="font-body text-body-sm text-light-on-surface-variant dark:text-dark-on-surface-variant hover:text-light-on-surface dark:hover:text-dark-on-surface focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-light-primary rounded"
          >
            My Jobs
          </Link>
          <span
            className="text-light-on-surface-variant dark:text-dark-on-surface-variant"
            aria-hidden="true"
          >
            /
          </span>
          <span className="font-label text-label-lg text-light-on-surface dark:text-dark-on-surface truncate">
            {label}
          </span>
        </nav>
      </div>

      <Link
        href={`/my-jobs/${jobId}/studio`}
        className="inline-flex items-center gap-xs h-8 px-md rounded bg-light-primary dark:bg-dark-primary text-light-on-primary dark:text-dark-on-primary hover:bg-light-on-primary-container dark:hover:bg-dark-on-primary-container transition-colors duration-state-change shrink-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-light-primary focus-visible:ring-offset-2"
      >
        <span className="font-label text-label-md lg:text-label-lg">Generate Application</span>
      </Link>
    </header>
  );
}

/** Contextual sticky header for a recruiter detail screen (replaces the default header). */
function RecruiterDetailHeader({ recruiterId }: { recruiterId: string }) {
  // Live breadcrumb: the recruiter name resolves from the API (Step 19).
  const [label, setLabel] = useState("Recruiter");

  useEffect(() => {
    let cancelled = false;
    apiFetch<{ data: { fullName: string } }>(
      `/api/v1/recruiters/${recruiterId}`,
    )
      .then((result) => {
        if (!cancelled) setLabel(result.data.fullName);
      })
      .catch(() => {
        if (!cancelled) setLabel("Recruiter detail");
      });
    return () => {
      cancelled = true;
    };
  }, [recruiterId]);

  return (
    <header className="sticky top-0 z-20 h-12 px-lg lg:px-xl bg-light-surface-container-lowest dark:bg-dark-surface-container-low border-b border-light-outline-variant dark:border-dark-outline-variant flex items-center justify-between gap-sm lg:gap-lg">
      <div className="flex items-center gap-sm min-w-0">
        <Link
          href="/recruiters"
          className="inline-flex lg:hidden items-center gap-xs rounded text-light-on-surface-variant dark:text-dark-on-surface-variant hover:text-light-on-surface dark:hover:text-dark-on-surface focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-light-primary transition-colors duration-state-change"
        >
          <ArrowLeftIcon className="w-4 h-4" />
          <span className="font-label text-label-md">Recruiters</span>
        </Link>

        <nav aria-label="Breadcrumb" className="hidden lg:flex items-center gap-sm min-w-0">
          <Link
            href="/recruiters"
            className="font-body text-body-sm text-light-on-surface-variant dark:text-dark-on-surface-variant hover:text-light-on-surface dark:hover:text-dark-on-surface focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-light-primary rounded"
          >
            Recruiters
          </Link>
          <span
            className="text-light-on-surface-variant dark:text-dark-on-surface-variant"
            aria-hidden="true"
          >
            /
          </span>
          <span className="font-label text-label-lg text-light-on-surface dark:text-dark-on-surface truncate">
            {label}
          </span>
        </nav>
      </div>

    </header>
  );
}

/** Contextual sticky header for the Recruiters screen (replaces the default header). */
function RecruitersHeader() {
  return (
    <header className="sticky top-0 z-20 h-12 px-lg lg:px-xl bg-light-surface-container-lowest dark:bg-dark-surface-container-low border-b border-light-outline-variant dark:border-dark-outline-variant flex items-center justify-between gap-lg">
      {/* Mobile: title */}
      <span className="lg:hidden font-title text-title-md text-light-on-surface dark:text-dark-on-surface">
        Recruiters
      </span>

      {/* Desktop: breadcrumb */}
      <nav aria-label="Breadcrumb" className="hidden lg:flex items-center gap-sm">
        <span className="font-body text-body-sm text-light-on-surface-variant dark:text-dark-on-surface-variant">
          Workspace
        </span>
        <span
          className="text-light-on-surface-variant dark:text-dark-on-surface-variant"
          aria-hidden="true"
        >
          /
        </span>
        <span className="font-label text-label-lg text-light-on-surface dark:text-dark-on-surface">
          Recruiters
        </span>
      </nav>

      {/* The add-recruiter action lives in the page itself (inline form) */}
    </header>
  );
}

/** Contextual sticky header for the Communications screen (replaces the default header). */
function CommunicationsHeader() {
  const [syncLabel, setSyncLabel] = useState<string>("Gmail…");

  useEffect(() => {
    let cancelled = false;
    queueMicrotask(() => {
      fetchGmailSyncStatus()
        .then((status) => {
          if (cancelled) return;
          const connection = status.connection;
          if (!connection.configured) {
            setSyncLabel("Gmail not configured");
          } else if (!connection.connected) {
            setSyncLabel(connection.status === "reauth_required" ? "Gmail reconnect needed" : "Gmail disconnected");
          } else if (connection.sync.locked) {
            setSyncLabel("Gmail syncing…");
          } else if (connection.sync.lastSuccessAt) {
            const elapsedMs = Date.now() - Date.parse(connection.sync.lastSuccessAt);
            const minutes = Math.max(0, Math.round(elapsedMs / 60000));
            setSyncLabel(minutes < 1 ? "Gmail synced just now" : minutes < 60 ? `Gmail synced ${minutes}m ago` : "Gmail synced");
          } else {
            setSyncLabel("Gmail not synced yet");
          }
        })
        .catch(() => {
          if (!cancelled) setSyncLabel("Gmail status unavailable");
        });
    });
    return () => {
      cancelled = true;
    };
  }, []);

  return (
    <header className="sticky top-0 z-20 h-12 px-lg lg:px-xl bg-light-surface-container-lowest dark:bg-dark-surface-container-low border-b border-light-outline-variant dark:border-dark-outline-variant flex items-center justify-between">
      {/* Mobile: title */}
      <span className="lg:hidden font-title text-title-md text-light-on-surface dark:text-dark-on-surface">
        Communications
      </span>

      {/* Desktop: breadcrumb */}
      <nav aria-label="Breadcrumb" className="hidden lg:flex items-center gap-sm">
        <span className="font-body text-body-sm text-light-on-surface-variant dark:text-dark-on-surface-variant">
          Workspace
        </span>
        <span
          className="text-light-on-surface-variant dark:text-dark-on-surface-variant"
          aria-hidden="true"
        >
          /
        </span>
        <span className="font-label text-label-lg text-light-on-surface dark:text-dark-on-surface">
          Communications
        </span>
      </nav>

      {/* Gmail sync status (live) */}
      <span className="font-mono text-mono-sm text-light-on-surface-variant dark:text-dark-on-surface-variant">
        {syncLabel}
      </span>
    </header>
  );
}

/** Contextual sticky header for the Application Tracker screen (replaces the default header). */
function ApplicationsHeader() {
  return (
    <header className="sticky top-0 z-20 h-12 px-lg lg:px-xl bg-light-surface-container-lowest dark:bg-dark-surface-container-low border-b border-light-outline-variant dark:border-dark-outline-variant flex items-center justify-between gap-lg">
      {/* Mobile: title */}
      <span className="lg:hidden font-title text-title-md text-light-on-surface dark:text-dark-on-surface">
        Applications
      </span>

      {/* Desktop: breadcrumb */}
      <nav aria-label="Breadcrumb" className="hidden lg:flex items-center gap-sm">
        <span className="font-body text-body-sm text-light-on-surface-variant dark:text-dark-on-surface-variant">
          Workspace
        </span>
        <span
          className="text-light-on-surface-variant dark:text-dark-on-surface-variant"
          aria-hidden="true"
        >
          /
        </span>
        <span className="font-label text-label-lg text-light-on-surface dark:text-dark-on-surface">
          Applications
        </span>
      </nav>

      {/* CTA into the Add Job flow (same target as the shell's Add Job CTAs) */}
      <Link
        href="/my-jobs/new"
        className="inline-flex items-center h-8 px-md rounded bg-light-primary dark:bg-dark-primary text-light-on-primary dark:text-dark-on-primary hover:bg-light-on-primary-container dark:hover:opacity-90 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-light-primary focus-visible:ring-offset-2 transition-colors duration-state-change shrink-0"
      >
        <span className="lg:hidden font-label text-label-md">+ New</span>
        <span className="hidden lg:inline font-label text-label-lg">+ New Application</span>
      </Link>
    </header>
  );
}

/** Contextual sticky header for an application detail screen (replaces the default header). */
function ApplicationDetailHeader({ applicationId }: { applicationId: string }) {
  const application = getApplicationDetail(applicationId);
  const label = application
    ? `${application.company} — ${application.position}`
    : "Application detail";

  return (
    <header className="sticky top-0 z-20 h-12 px-lg lg:px-xl bg-light-surface-container-lowest dark:bg-dark-surface-container-low border-b border-light-outline-variant dark:border-dark-outline-variant flex items-center justify-between gap-sm lg:gap-lg">
      <div className="flex items-center gap-sm min-w-0">
        <Link
          href="/applications"
          className="inline-flex lg:hidden items-center gap-xs rounded text-light-on-surface-variant dark:text-dark-on-surface-variant hover:text-light-on-surface dark:hover:text-dark-on-surface focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-light-primary transition-colors duration-state-change"
        >
          <ArrowLeftIcon className="w-4 h-4" />
          <span className="font-label text-label-md">Applications</span>
        </Link>

        <nav aria-label="Breadcrumb" className="hidden lg:flex items-center gap-sm min-w-0">
          <Link
            href="/applications"
            className="font-body text-body-sm text-light-on-surface-variant dark:text-dark-on-surface-variant hover:text-light-on-surface dark:hover:text-dark-on-surface focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-light-primary rounded"
          >
            Applications
          </Link>
          <span
            className="text-light-on-surface-variant dark:text-dark-on-surface-variant"
            aria-hidden="true"
          >
            /
          </span>
          <span className="font-label text-label-lg text-light-on-surface dark:text-dark-on-surface truncate">
            {label}
          </span>
        </nav>
      </div>

      {/* Entry point into the follow-up workflow for this application */}
      <Link
        href="/follow-ups"
        className="inline-flex items-center h-8 px-md rounded bg-light-primary dark:bg-dark-primary text-light-on-primary dark:text-dark-on-primary hover:bg-light-on-primary-container dark:hover:opacity-90 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-light-primary focus-visible:ring-offset-2 transition-colors duration-state-change shrink-0"
      >
        <span className="lg:hidden font-label text-label-md">Follow up</span>
        <span className="hidden lg:inline font-label text-label-lg">Follow-ups</span>
      </Link>
    </header>
  );
}

/** Contextual sticky header for the Follow-up Center screen (replaces the default header). */
function FollowupsHeader() {
  return (
    <header className="sticky top-0 z-20 h-12 px-lg lg:px-xl bg-light-surface-container-lowest dark:bg-dark-surface-container-low border-b border-light-outline-variant dark:border-dark-outline-variant flex items-center justify-between gap-lg">
      {/* Mobile: title */}
      <span className="lg:hidden font-title text-title-md text-light-on-surface dark:text-dark-on-surface">
        Follow-up Center
      </span>

      {/* Desktop: breadcrumb */}
      <nav aria-label="Breadcrumb" className="hidden lg:flex items-center gap-sm">
        <span className="font-body text-body-sm text-light-on-surface-variant dark:text-dark-on-surface-variant">
          Workspace
        </span>
        <span
          className="text-light-on-surface-variant dark:text-dark-on-surface-variant"
          aria-hidden="true"
        >
          /
        </span>
        <span className="font-label text-label-lg text-light-on-surface dark:text-dark-on-surface">
          Follow-up Center
        </span>
      </nav>

      {/* Cadence / approval status */}
      <span className="font-mono text-mono-sm text-light-on-surface-variant dark:text-dark-on-surface-variant shrink-0">
        <span className="lg:hidden">5 / 7 BD</span>
        <span className="hidden lg:inline">Manual approval required · Never auto-sends</span>
      </span>
    </header>
  );
}

export default function Topbar() {
  const pathname = usePathname();

  // The Application Studio renders its own full-height chrome (header,
  // mobile panel switcher, sticky action bar) — no shell topbar here.
  if (isStudioPath(pathname)) {
    return null;
  }

  if (isJobDetailPath(pathname)) {
    return <JobDetailHeader jobId={pathname.slice("/my-jobs/".length)} />;
  }

  if (pathname.startsWith("/my-jobs/new")) {
    return <AddJobHeader />;
  }

  // Detail check must precede the list check: /recruiters/[id] also
  // matches the "/recruiters" prefix.
  if (isRecruiterDetailPath(pathname)) {
    return (
      <RecruiterDetailHeader recruiterId={pathname.slice("/recruiters/".length)} />
    );
  }

  if (pathname.startsWith("/recruiters")) {
    return <RecruitersHeader />;
  }

  if (pathname.startsWith("/communications")) {
    return <CommunicationsHeader />;
  }

  // Detail check must precede the list check: /applications/[id] also
  // matches the "/applications" prefix.
  if (isApplicationDetailPath(pathname)) {
    return (
      <ApplicationDetailHeader
        applicationId={pathname.slice("/applications/".length)}
      />
    );
  }

  if (pathname.startsWith("/applications")) {
    return <ApplicationsHeader />;
  }

  // The follow-up composer renders its own stateful header, so the
  // topbar steps aside for it before the Follow-up Center list check.
  if (isFollowupComposerPath(pathname)) {
    return null;
  }

  if (pathname.startsWith("/follow-ups")) {
    return <FollowupsHeader />;
  }

  // The Documents screen renders its own stateful header (upload actions
  // drive a hidden file input owned by the page) — no shell topbar here.
  if (pathname.startsWith("/documents")) {
    return null;
  }

  // The Profile screen renders its own stateful header (save button +
  // sync status live in the page) — no shell topbar here either.
  if (pathname.startsWith("/profile")) {
    return null;
  }

  // The Integrations screen renders its own stateful header (the live
  // connected count lives there) — no shell topbar here either.
  if (pathname.startsWith("/integrations")) {
    return null;
  }

  // The Settings screen renders its own stateful header (save action) —
  // no shell topbar here either.
  if (pathname.startsWith("/settings")) {
    return null;
  }

  const pageTitle = pathname.startsWith("/my-jobs") ? "My Jobs" : "Overview";

  return <DefaultTopbar pageTitle={pageTitle} />;
}

/**
 * Default shell header (Overview / My Jobs): live global search, New
 * application deep link, real follow-up notifications and the signed-in
 * user's menu (profile, appearance, sign out).
 */
function DefaultTopbar({ pageTitle }: { pageTitle: string }) {
  const router = useRouter();
  const { data: session } = authClient.useSession();
  const userName = session?.user?.name ?? null;
  const userEmail = session?.user?.email ?? null;
  const displayName = userName ?? userEmail ?? "Account";
  const initials = initialsOf(userName, userEmail);

  const [openMenu, setOpenMenu] = useState<"notifications" | "user" | null>(null);
  const [notifications, setNotifications] = useState<FollowupViewDto[] | null>(null);
  const [notificationsError, setNotificationsError] = useState(false);
  const [isDark, setIsDark] = useState(false);
  const [isSigningOut, setIsSigningOut] = useState(false);
  const [signOutError, setSignOutError] = useState<string | null>(null);

  const loadNotifications = useCallback(async () => {
    try {
      const result = await fetchFollowUps();
      setNotifications(
        result.items
          .filter((item) => ACTIONABLE_REMINDER_STATES.has(item.reminder.state))
          .sort((a, b) => a.reminder.dueDate.localeCompare(b.reminder.dueDate)),
      );
      setNotificationsError(false);
    } catch {
      setNotificationsError(true);
    }
  }, []);

  useEffect(() => {
    queueMicrotask(() => {
      void loadNotifications();
      const stored = window.localStorage.getItem("careerpilot-theme");
      if (stored) {
        if (stored === "dark") document.documentElement.classList.add("dark");
        else document.documentElement.classList.remove("dark");
      }
      setIsDark(document.documentElement.classList.contains("dark"));
    });
  }, [loadNotifications]);

  // Close either dropdown on outside click or Escape.
  useEffect(() => {
    if (!openMenu) return;
    function onPointerDown(event: MouseEvent) {
      const target = event.target as HTMLElement | null;
      if (!target?.closest("[data-topbar-menu]")) setOpenMenu(null);
    }
    function onKeyDown(event: KeyboardEvent) {
      if (event.key === "Escape") setOpenMenu(null);
    }
    document.addEventListener("mousedown", onPointerDown);
    document.addEventListener("keydown", onKeyDown);
    return () => {
      document.removeEventListener("mousedown", onPointerDown);
      document.removeEventListener("keydown", onKeyDown);
    };
  }, [openMenu]);

  const dueCount = (notifications ?? []).filter(
    (n) => n.reminder.state === "due",
  ).length;
  const hasAttention = (notifications ?? []).some(
    (n) => n.reminder.state === "due" || n.reminder.state === "draft_ready",
  );

  function toggleTheme() {
    const next = !isDark;
    setIsDark(next);
    document.documentElement.classList.toggle("dark", next);
    window.localStorage.setItem("careerpilot-theme", next ? "dark" : "light");
  }

  async function signOut() {
    setIsSigningOut(true);
    setSignOutError(null);
    try {
      await authClient.signOut();
      setOpenMenu(null);
      router.replace("/login");
      router.refresh();
    } catch {
      setSignOutError("Could not sign out. Please try again.");
      setIsSigningOut(false);
    }
  }

  const closeMenus = () => setOpenMenu(null);

  const notificationsPanel = (
    <div
      role="region"
      aria-label="Notifications"
      className="absolute right-0 mt-sm w-80 max-w-[calc(100vw-2rem)] bg-light-surface-container-lowest dark:bg-dark-surface-container-low border border-light-outline-variant dark:border-dark-outline-variant rounded-md shadow-lg overflow-hidden z-50"
    >
      <div className="flex items-center justify-between px-lg py-md border-b border-light-outline-variant dark:border-dark-outline-variant">
        <span className="font-title text-title-md text-light-on-surface dark:text-dark-on-surface">
          Notifications
        </span>
        <span className="font-mono text-mono-sm text-light-on-surface-variant dark:text-dark-on-surface-variant">
          {notifications === null && !notificationsError
            ? "Loading…"
            : dueCount > 0
              ? `${dueCount} due`
              : "None due"}
        </span>
      </div>
      {notificationsError ? (
        <div className="px-lg py-md flex items-center justify-between gap-sm">
          <span role="alert" className="font-body text-body-sm text-light-error dark:text-dark-error">
            Couldn’t load notifications.
          </span>
          <button
            type="button"
            onClick={() => void loadNotifications()}
            className="text-label-md font-label text-light-primary dark:text-dark-primary hover:underline shrink-0"
          >
            Retry
          </button>
        </div>
      ) : notifications === null ? (
        <p className="px-lg py-md font-body text-body-sm text-light-on-surface-variant dark:text-dark-on-surface-variant">
          Loading notifications…
        </p>
      ) : notifications.length === 0 ? (
        <p className="px-lg py-md font-body text-body-sm text-light-on-surface-variant dark:text-dark-on-surface-variant">
          No follow-ups need attention right now.
        </p>
      ) : (
        <>
          <ul className="divide-y divide-light-outline-variant dark:divide-dark-outline-variant max-h-80 overflow-y-auto">
            {notifications.map((item) => (
              <li key={item.reminder.id}>
                <Link
                  href={`/follow-ups/${item.reminder.id}`}
                  onClick={closeMenus}
                  className="block px-lg py-md hover:bg-light-surface-container-low dark:hover:bg-dark-surface-container transition-colors duration-state-change focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-light-primary"
                >
                  <div className="flex items-start justify-between gap-sm">
                    <span className="font-label text-label-md text-light-on-surface dark:text-dark-on-surface">
                      {item.application.company ?? "Application"} · follow-up{" "}
                      {item.reminder.followupSequence}
                    </span>
                    <span className="font-mono text-mono-sm text-light-on-surface-variant dark:text-dark-on-surface-variant shrink-0">
                      {formatShortDate(item.reminder.dueDate)}
                    </span>
                  </div>
                  <p className="font-body text-body-sm text-light-on-surface-variant dark:text-dark-on-surface-variant mt-xs">
                    {item.application.jobTitle
                      ? `${item.application.jobTitle} — `
                      : ""}
                    {item.reminder.state === "due"
                      ? "Due now. Review and approve before anything is sent."
                      : item.reminder.state === "draft_ready"
                        ? "Draft ready for your review."
                        : item.reminder.state === "generating"
                          ? "Draft is being generated."
                          : "Scheduled follow-up."}
                  </p>
                </Link>
              </li>
            ))}
          </ul>
          <Link
            href="/follow-ups"
            onClick={closeMenus}
            className="block px-lg py-md border-t border-light-outline-variant dark:border-dark-outline-variant font-label text-label-md text-light-primary dark:text-dark-primary hover:underline"
          >
            View all follow-ups
          </Link>
        </>
      )}
    </div>
  );

  const userPanel = (
    <div
      role="menu"
      aria-label="User menu"
      className="absolute right-0 mt-sm w-64 max-w-[calc(100vw-2rem)] bg-light-surface-container-lowest dark:bg-dark-surface-container-low border border-light-outline-variant dark:border-dark-outline-variant rounded-md shadow-lg py-xs z-50"
    >
      <div className="px-md py-sm border-b border-light-outline-variant dark:border-dark-outline-variant">
        <p className="font-label text-label-lg text-light-on-surface dark:text-dark-on-surface truncate">
          {displayName}
        </p>
        {userEmail ? (
          <p className="font-body text-body-sm text-light-on-surface-variant dark:text-dark-on-surface-variant truncate">
            {userEmail}
          </p>
        ) : null}
      </div>
      <Link
        href="/profile"
        role="menuitem"
        onClick={closeMenus}
        className="flex items-center gap-sm px-md py-sm text-body-sm text-light-on-surface dark:text-dark-on-surface hover:bg-light-surface-container-low dark:hover:bg-dark-surface-container"
      >
        <span className="font-body text-body-sm">Profile &amp; base resume</span>
      </Link>
      <button
        id="theme-toggle-btn"
        type="button"
        role="menuitem"
        onClick={toggleTheme}
        className="w-full flex items-center justify-between px-md py-sm text-body-sm text-light-on-surface dark:text-dark-on-surface hover:bg-light-surface-container-low dark:hover:bg-dark-surface-container text-left"
      >
        <span className="font-body text-body-sm">Appearance</span>
        <span className="font-mono text-mono-sm text-light-on-surface-variant dark:text-dark-on-surface-variant">
          {isDark ? "Dark" : "Light"}
        </span>
      </button>
      <Link
        href="/settings"
        role="menuitem"
        onClick={closeMenus}
        className="flex items-center gap-sm px-md py-sm text-body-sm text-light-on-surface dark:text-dark-on-surface hover:bg-light-surface-container-low dark:hover:bg-dark-surface-container"
      >
        <span className="font-body text-body-sm">Workspace settings</span>
      </Link>
      <div className="border-t border-light-outline-variant dark:border-dark-outline-variant mt-xs pt-xs">
        {signOutError ? (
          <p role="alert" className="px-md py-sm font-body text-body-sm text-light-error dark:text-dark-error">
            {signOutError}
          </p>
        ) : null}
        <button
          type="button"
          role="menuitem"
          disabled={isSigningOut}
          onClick={() => void signOut()}
          className="w-full flex items-center gap-sm px-md py-sm text-body-sm text-light-error dark:text-dark-error hover:bg-light-surface-container-low dark:hover:bg-dark-surface-container text-left disabled:opacity-50"
        >
          <span className="font-body text-body-sm">
            {isSigningOut ? "Signing out…" : "Sign out"}
          </span>
        </button>
      </div>
    </div>
  );

  const notificationsButton = (id: string) => (
    <button
      id={id}
      type="button"
      aria-label={
        dueCount > 0
          ? `Notifications (${dueCount} follow-up${dueCount === 1 ? "" : "s"} due)`
          : "Notifications"
      }
      aria-expanded={openMenu === "notifications"}
      aria-haspopup="true"
      onClick={() =>
        setOpenMenu((prev) => (prev === "notifications" ? null : "notifications"))
      }
      className="relative inline-flex items-center justify-center w-8 h-8 rounded border border-light-outline-variant dark:border-dark-outline-variant bg-light-surface-container-lowest dark:bg-dark-surface-container text-light-on-surface-variant dark:text-dark-on-surface-variant hover:bg-light-surface-container-low dark:hover:bg-dark-surface-container-high hover:text-light-on-surface dark:hover:text-dark-on-surface focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-light-primary transition-colors duration-state-change"
    >
      <BellIcon className="w-4 h-4" />
      {hasAttention ? (
        <span
          className="absolute top-1.5 right-1.5 w-1.5 h-1.5 rounded-full bg-light-primary dark:bg-dark-primary"
          aria-hidden="true"
        />
      ) : null}
    </button>
  );

  const userButton = (id: string) => (
    <button
      id={id}
      type="button"
      aria-label="Open user menu"
      aria-expanded={openMenu === "user"}
      aria-haspopup="true"
      onClick={() => setOpenMenu((prev) => (prev === "user" ? null : "user"))}
      className="w-8 h-8 rounded-full bg-light-primary-container dark:bg-dark-primary-container text-light-on-primary-container dark:text-dark-on-primary-container border border-light-outline-variant dark:border-dark-outline-variant flex items-center justify-center hover:opacity-90 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-light-primary transition-opacity duration-state-change"
    >
      <span className="font-label text-label-md">{initials}</span>
    </button>
  );

  return (
    <header className="sticky top-0 z-20 h-12 px-lg lg:px-xl bg-light-surface-container-lowest dark:bg-dark-surface-container-low border-b border-light-outline-variant dark:border-dark-outline-variant flex items-center">
      {/* Compact mobile header (< lg) */}
      <div className="lg:hidden flex items-center justify-between gap-sm w-full min-w-0">
        <div className="flex items-center gap-sm min-w-0">
          <MobileMenuButton />
          <span
            id="mobile-breadcrumb"
            className="font-title text-title-md text-light-on-surface dark:text-dark-on-surface truncate"
          >
            {pageTitle}
          </span>
        </div>

        <div className="flex items-center gap-xs shrink-0">
          <button
            id="mobile-search-btn"
            type="button"
            aria-label="Search"
            onClick={openSearchDialog}
            className="inline-flex items-center justify-center w-8 h-8 rounded border border-light-outline-variant dark:border-dark-outline-variant bg-light-surface-container-low dark:bg-dark-surface-container text-light-on-surface-variant dark:text-dark-on-surface-variant hover:text-light-on-surface dark:hover:text-dark-on-surface focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-light-primary transition-colors duration-state-change"
          >
            <SearchIcon className="w-4 h-4" />
          </button>

          <div className="relative" data-topbar-menu>
            {notificationsButton("mobile-notif-btn")}
            {openMenu === "notifications" ? notificationsPanel : null}
          </div>

          <div className="relative" data-topbar-menu>
            {userButton("mobile-user-btn")}
            {openMenu === "user" ? userPanel : null}
          </div>
        </div>
      </div>

      {/* Desktop header (lg+) */}
      <div className="hidden lg:flex items-center justify-between gap-lg w-full min-w-0">
        {/* Left: breadcrumb */}
        <div className="flex items-center gap-md min-w-0">
          <nav aria-label="Breadcrumb" className="flex items-center gap-sm">
            <span className="font-body text-body-sm text-light-on-surface-variant dark:text-dark-on-surface-variant">
              Workspace
            </span>
            <span
              className="text-light-on-surface-variant dark:text-dark-on-surface-variant"
              aria-hidden="true"
            >
              /
            </span>
            <span
              id="breadcrumb-current"
              className="font-label text-label-lg text-light-on-surface dark:text-dark-on-surface"
            >
              {pageTitle}
            </span>
          </nav>
        </div>

        {/* Right: search, quick action, notifications, user */}
        <div className="flex items-center gap-sm">
          <button
            id="global-search-btn"
            type="button"
            aria-label="Open global search"
            onClick={openSearchDialog}
            className="h-8 w-56 md:w-64 px-md rounded border border-light-outline-variant dark:border-dark-outline-variant bg-light-surface-container-low dark:bg-dark-surface-container text-light-on-surface-variant dark:text-dark-on-surface-variant hover:border-light-outline dark:hover:border-dark-outline hover:text-light-on-surface dark:hover:text-dark-on-surface flex items-center justify-between gap-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-light-primary transition-colors duration-state-change"
          >
            <span className="flex items-center gap-sm">
              <SearchIcon className="w-3.5 h-3.5 shrink-0" />
              <span className="font-body text-body-sm">Search…</span>
            </span>
            <kbd className="font-mono text-mono-sm text-light-on-surface-variant dark:text-dark-on-surface-variant bg-light-surface-container-lowest dark:bg-dark-surface-container-high border border-light-outline-variant dark:border-dark-outline-variant px-xs rounded-sm">
              ⌘K
            </kbd>
          </button>

          <Link
            href="/applications?new=1"
            className="inline-flex items-center justify-center gap-xs h-8 px-md rounded bg-light-primary dark:bg-dark-primary text-light-on-primary dark:text-dark-on-primary hover:bg-light-on-primary-container dark:hover:opacity-90 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-light-primary focus-visible:ring-offset-2 transition-colors duration-state-change"
          >
            <PlusIcon className="w-3.5 h-3.5 shrink-0" />
            <span className="font-label text-label-lg">New application</span>
          </Link>

          <div className="relative" data-topbar-menu>
            {notificationsButton("notifications-btn")}
            {openMenu === "notifications" ? notificationsPanel : null}
          </div>

          <div className="relative" data-topbar-menu>
            {userButton("header-user-btn")}
            {openMenu === "user" ? userPanel : null}
          </div>
        </div>
      </div>
    </header>
  );
}
