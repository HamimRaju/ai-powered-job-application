"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { BookmarkIcon, BriefcaseIcon, GridIcon } from "./icons";
import { isFollowupComposerPath, isJobDetailPath, isNavActive, isRecruiterOutreachPath } from "./nav-items";
import { MobileMoreButton } from "./mobile-nav";

const bottomNavItemClass =
  "flex flex-col items-center justify-center gap-xs py-xs rounded focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-light-primary transition-colors duration-state-change";
const bottomNavInactiveClass =
  "text-light-on-surface-variant dark:text-dark-on-surface-variant hover:text-light-on-surface dark:hover:text-dark-on-surface";
const bottomNavActiveClass = "text-light-primary dark:text-dark-primary";

/**
 * Fixed bottom navigation for mobile (< lg). Desktop keeps the sidebar.
 */
export default function BottomNav() {
  const pathname = usePathname();

  // Job detail, Application Studio, outreach-composer and follow-up
  // composer routes replace the bottom nav with their own sticky action
  // bars (isJobDetailPath also covers /my-jobs/[id]/studio).
  if (
    isJobDetailPath(pathname) ||
    isRecruiterOutreachPath(pathname) ||
    isFollowupComposerPath(pathname)
  )
    return null;

  const overviewActive = isNavActive("/", pathname);
  const myJobsActive = isNavActive("/my-jobs", pathname);

  return (
    <nav
      aria-label="Mobile bottom navigation"
      className="fixed bottom-0 inset-x-0 z-30 h-16 lg:hidden grid grid-cols-4 items-center px-xs bg-light-surface-container-lowest dark:bg-dark-surface-container-low border-t border-light-outline-variant dark:border-dark-outline-variant"
    >
      <Link
        href="/"
        aria-current={overviewActive ? "page" : undefined}
        className={`${bottomNavItemClass} ${
          overviewActive ? bottomNavActiveClass : bottomNavInactiveClass
        }`}
      >
        <GridIcon className="w-4 h-4" />
        <span className="font-label text-label-sm">Overview</span>
      </Link>

      <Link
        href="/my-jobs"
        aria-current={myJobsActive ? "page" : undefined}
        className={`${bottomNavItemClass} ${
          myJobsActive ? bottomNavActiveClass : bottomNavInactiveClass
        }`}
      >
        <BookmarkIcon className="w-4 h-4" />
        <span className="font-label text-label-sm">My Jobs</span>
      </Link>

      <a
        href="#applications"
        className={`${bottomNavItemClass} ${bottomNavInactiveClass}`}
      >
        <BriefcaseIcon className="w-4 h-4" />
        <span className="font-label text-label-sm">Pipeline</span>
      </a>

      <MobileMoreButton />
    </nav>
  );
}
