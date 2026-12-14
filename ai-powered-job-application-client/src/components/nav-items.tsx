import type { ReactNode } from "react";
import {
  BookmarkIcon,
  BriefcaseIcon,
  ChartIcon,
  ClockIcon,
  FileIcon,
  GridIcon,
  MailIcon,
  PlugIcon,
  SettingsIcon,
  UserIcon,
  UsersIcon,
} from "./icons";

export type NavItem = {
  label: string;
  href: string;
  tooltip: string;
  icon: ReactNode;
  badge?: string;
  dot?: boolean;
};

/**
 * Whether a nav item is active for the current pathname: exact match or a
 * nested sub-route (e.g. /my-jobs/new keeps "My Jobs" active). Hash-only
 * placeholder links are never active.
 */
export function isNavActive(href: string, pathname: string): boolean {
  if (href.startsWith("#")) return false;
  return pathname === href || pathname.startsWith(`${href}/`);
}

/**
 * True on job-detail routes (/my-jobs/[id]). These screens use their own
 * contextual header and sticky action bar instead of the default chrome.
 */
export function isJobDetailPath(pathname: string): boolean {
  return pathname.startsWith("/my-jobs/") && pathname !== "/my-jobs/new";
}

/**
 * True on Application Studio routes (/my-jobs/[id]/studio). The studio
 * renders its own full-height chrome: header, mobile panel switcher and
 * sticky action bar, so the shell topbar and bottom nav step aside.
 */
export function isStudioPath(pathname: string): boolean {
  return /^\/my-jobs\/[^/]+\/studio$/.test(pathname);
}

/**
 * True on recruiter-detail routes (/recruiters/[id]). These screens use a
 * contextual header (back link + breadcrumb) instead of the default chrome.
 */
export function isRecruiterDetailPath(pathname: string): boolean {
  return pathname.startsWith("/recruiters/") && pathname !== "/recruiters/new";
}

/**
 * True on recruiter outreach routes (/recruiters/[id]/outreach). The
 * composer renders its own sticky header and mobile action bar, so the
 * shell topbar and bottom nav stand aside.
 */
export function isRecruiterOutreachPath(pathname: string): boolean {
  return /^\/recruiters\/[^/]+\/outreach$/.test(pathname);
}

/**
 * True on application-detail routes (/applications/[id]). These screens
 * use a contextual header (back link + breadcrumb) instead of the default
 * chrome.
 */
export function isApplicationDetailPath(pathname: string): boolean {
  return pathname.startsWith("/applications/") && pathname !== "/applications/new";
}

/**
 * True on follow-up composer routes (/follow-ups/[id]). The composer
 * renders its own sticky header and mobile action bar, so the shell
 * topbar and bottom nav stand aside.
 */
export function isFollowupComposerPath(pathname: string): boolean {
  return /^\/follow-ups\/[^/]+$/.test(pathname);
}

export const workspaceNav: NavItem[] = [
  {
    label: "Dashboard",
    href: "/dashboard",
    tooltip: "Dashboard",
    icon: <GridIcon className="w-4 h-4 shrink-0" />,
  },
  {
    label: "My Jobs",
    href: "/my-jobs",
    tooltip: "My Jobs (9)",
    badge: "9",
    icon: <BookmarkIcon className="w-4 h-4 shrink-0" />,
  },
  {
    label: "Applications",
    href: "/applications",
    tooltip: "Applications (14)",
    badge: "14",
    icon: <BriefcaseIcon className="w-4 h-4 shrink-0" />,
  },
  {
    label: "Recruiters",
    href: "/recruiters",
    tooltip: "Recruiters",
    icon: <UsersIcon className="w-4 h-4 shrink-0" />,
  },
  {
    label: "Communications",
    href: "/communications",
    tooltip: "Communications (3)",
    badge: "3",
    icon: <MailIcon className="w-4 h-4 shrink-0" />,
  },
  {
    label: "Follow-ups",
    href: "/follow-ups",
    tooltip: "Follow-ups (2 due)",
    badge: "2",
    icon: <ClockIcon className="w-4 h-4 shrink-0" />,
  },
  {
    label: "Documents",
    href: "/documents",
    tooltip: "Documents (5)",
    badge: "5",
    icon: <FileIcon className="w-4 h-4 shrink-0" />,
  },
  {
    label: "Analytics",
    href: "#analytics",
    tooltip: "Analytics",
    icon: <ChartIcon className="w-4 h-4 shrink-0" />,
  },
];

export const utilityNav: NavItem[] = [
  {
    label: "Profile",
    href: "/profile",
    tooltip: "Profile",
    icon: <UserIcon className="w-4 h-4 shrink-0" />,
  },
  {
    label: "Integrations",
    href: "/integrations",
    tooltip: "Integrations",
    icon: <PlugIcon className="w-4 h-4 shrink-0" />,
  },
  {
    label: "Settings",
    href: "/settings",
    tooltip: "Settings",
    icon: <SettingsIcon className="w-4 h-4 shrink-0" />,
  },
];
