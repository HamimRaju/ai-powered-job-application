'use client';

import Link from "next/link";
import { usePathname } from "next/navigation";
import { useEffect, useState } from "react";
import { ArrowLeftIcon, BellIcon, PlusIcon, SearchIcon } from "./icons";
import {
  isApplicationDetailPath,
  isFollowupComposerPath,
  isJobDetailPath,
  isRecruiterDetailPath,
  isRecruiterOutreachPath,
  isStudioPath,
} from "./nav-items";
import { MobileMenuButton } from "./mobile-nav";
import { apiFetch } from "../lib/api";
import { fetchGmailSyncStatus } from "../lib/gmail";
import { getJobDetail } from "../lib/job-details";
import { getApplicationDetail } from "../lib/applications";

const notifications = [
  {
    title: "Follow-up due: Linear",
    time: "2h",
    body: "Send thank-you note after Staff Product Designer panel.",
  },
  {
    title: "Recruiter reply · Vercel",
    time: "5h",
    body: "Sarah Chen proposed two slots for Tuesday afternoon.",
  },
  {
    title: "Tailored resume ready",
    time: "1d",
    body: "94% keyword alignment for Stripe Design Systems.",
  },
];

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

      {/* Outreach composer arrives with the communications step — no CTA yet */}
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
  // matches the "/recruiters" prefix. The outreach composer renders its
  // own stateful header, so the topbar steps aside for it first.
  if (isRecruiterOutreachPath(pathname)) {
    return null;
  }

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
            className="inline-flex items-center justify-center w-8 h-8 rounded border border-light-outline-variant dark:border-dark-outline-variant bg-light-surface-container-low dark:bg-dark-surface-container text-light-on-surface-variant dark:text-dark-on-surface-variant hover:text-light-on-surface dark:hover:text-dark-on-surface focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-light-primary transition-colors duration-state-change"
          >
            <SearchIcon className="w-4 h-4" />
          </button>

          <button
            id="mobile-notif-btn"
            type="button"
            aria-label="Notifications (3 unread)"
            className="relative inline-flex items-center justify-center w-8 h-8 rounded border border-light-outline-variant dark:border-dark-outline-variant bg-light-surface-container-lowest dark:bg-dark-surface-container text-light-on-surface-variant dark:text-dark-on-surface-variant hover:bg-light-surface-container-low dark:hover:bg-dark-surface-container hover:text-light-on-surface dark:hover:text-dark-on-surface focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-light-primary transition-colors duration-state-change"
          >
            <BellIcon className="w-4 h-4" />
            <span
              className="absolute top-1.5 right-1.5 w-1.5 h-1.5 rounded-full bg-light-primary dark:bg-dark-primary"
              aria-hidden="true"
            />
          </button>

          <button
            id="mobile-user-btn"
            type="button"
            aria-label="User profile"
            className="w-8 h-8 rounded-full bg-light-primary-container dark:bg-dark-primary-container text-light-on-primary-container dark:text-dark-on-primary-container border border-light-outline-variant dark:border-dark-outline-variant flex items-center justify-center hover:opacity-90 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-light-primary transition-opacity duration-state-change"
          >
            <span className="font-label text-label-md">AR</span>
          </button>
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

          <button
            type="button"
            className="inline-flex items-center justify-center gap-xs h-8 px-md rounded bg-light-primary dark:bg-dark-primary text-light-on-primary dark:text-dark-on-primary hover:bg-light-on-primary-container dark:hover:opacity-90 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-light-primary focus-visible:ring-offset-2 transition-colors duration-state-change"
          >
            <PlusIcon className="w-3.5 h-3.5 shrink-0" />
            <span className="font-label text-label-lg">New application</span>
          </button>

          <div className="relative">
            <button
              id="notifications-btn"
              type="button"
              aria-label="Notifications (3 unread)"
              aria-expanded="false"
              aria-haspopup="true"
              className="relative inline-flex items-center justify-center w-8 h-8 rounded border border-light-outline-variant dark:border-dark-outline-variant bg-light-surface-container-lowest dark:bg-dark-surface-container text-light-on-surface-variant dark:text-dark-on-surface-variant hover:bg-light-surface-container-low dark:hover:bg-dark-surface-container-high hover:text-light-on-surface dark:hover:text-dark-on-surface focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-light-primary transition-colors duration-state-change"
            >
              <BellIcon className="w-4 h-4" />
              <span className="absolute top-1.5 right-1.5 w-1.5 h-1.5 rounded-full bg-light-primary dark:bg-dark-primary" />
            </button>

            {/* Notifications menu (closed in static state) */}
            <div
              id="notifications-menu"
              role="region"
              aria-label="Notifications"
              className="hidden absolute right-0 mt-sm w-80 bg-light-surface-container-lowest dark:bg-dark-surface-container-low border border-light-outline-variant dark:border-dark-outline-variant rounded-md shadow-lg overflow-hidden z-50"
            >
              <div className="flex items-center justify-between px-lg py-md border-b border-light-outline-variant dark:border-dark-outline-variant">
                <span className="font-title text-title-md text-light-on-surface dark:text-dark-on-surface">
                  Notifications
                </span>
                <span className="font-mono text-mono-sm text-light-on-surface-variant dark:text-dark-on-surface-variant">
                  3 unread
                </span>
              </div>
              <ul className="divide-y divide-light-outline-variant dark:divide-dark-outline-variant">
                {notifications.map((n) => (
                  <li
                    key={n.title}
                    className="px-lg py-md hover:bg-light-surface-container-low dark:hover:bg-dark-surface-container transition-colors duration-state-change"
                  >
                    <div className="flex items-start justify-between gap-sm">
                      <span className="font-label text-label-md text-light-on-surface dark:text-dark-on-surface">
                        {n.title}
                      </span>
                      <span className="font-mono text-mono-sm text-light-on-surface-variant dark:text-dark-on-surface-variant">
                        {n.time}
                      </span>
                    </div>
                    <p className="font-body text-body-sm text-light-on-surface-variant dark:text-dark-on-surface-variant mt-xs">
                      {n.body}
                    </p>
                  </li>
                ))}
              </ul>
            </div>
          </div>

          <div className="relative">
            <button
              id="header-user-btn"
              type="button"
              aria-label="Open user menu"
              aria-expanded="false"
              aria-haspopup="true"
              className="w-8 h-8 rounded-full bg-light-primary-container dark:bg-dark-primary-container text-light-on-primary-container dark:text-dark-on-primary-container border border-light-outline-variant dark:border-dark-outline-variant flex items-center justify-center hover:opacity-90 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-light-primary transition-opacity duration-state-change"
            >
              <span className="font-label text-label-md">AR</span>
            </button>

            {/* User dropdown (closed in static state) */}
            <div
              id="user-dropdown"
              role="menu"
              aria-label="User menu"
              className="hidden absolute right-0 mt-sm w-56 bg-light-surface-container-lowest dark:bg-dark-surface-container-low border border-light-outline-variant dark:border-dark-outline-variant rounded-md shadow-lg py-xs z-50"
            >
              <div className="px-md py-sm border-b border-light-outline-variant dark:border-dark-outline-variant">
                <p className="font-label text-label-lg text-light-on-surface dark:text-dark-on-surface">
                  Alex Rivera
                </p>
                <p className="font-body text-body-sm text-light-on-surface-variant dark:text-dark-on-surface-variant">
                  alex@rivera.design
                </p>
              </div>
              <Link
                href="/profile"
                role="menuitem"
                className="flex items-center gap-sm px-md py-sm text-body-sm text-light-on-surface dark:text-dark-on-surface hover:bg-light-surface-container-low dark:hover:bg-dark-surface-container"
              >
                <span className="font-body text-body-sm">Profile &amp; base resume</span>
              </Link>
              <button
                id="theme-toggle-btn"
                type="button"
                role="menuitem"
                className="w-full flex items-center justify-between px-md py-sm text-body-sm text-light-on-surface dark:text-dark-on-surface hover:bg-light-surface-container-low dark:hover:bg-dark-surface-container text-left"
              >
                <span className="font-body text-body-sm">Appearance</span>
                <span
                  id="theme-label"
                  className="font-mono text-mono-sm text-light-on-surface-variant dark:text-dark-on-surface-variant"
                >
                  Light
                </span>
              </button>
              <Link
                href="/settings"
                role="menuitem"
                className="flex items-center gap-sm px-md py-sm text-body-sm text-light-on-surface dark:text-dark-on-surface hover:bg-light-surface-container-low dark:hover:bg-dark-surface-container"
              >
                <span className="font-body text-body-sm">Workspace settings</span>
              </Link>
              <div className="border-t border-light-outline-variant dark:border-dark-outline-variant mt-xs pt-xs">
                <button
                  type="button"
                  role="menuitem"
                  className="w-full flex items-center gap-sm px-md py-sm text-body-sm text-light-error dark:text-dark-error hover:bg-light-surface-container-low dark:hover:bg-dark-surface-container text-left"
                >
                  <span className="font-body text-body-sm">Sign out</span>
                </button>
              </div>
            </div>
          </div>
        </div>
      </div>
    </header>
  );
}
