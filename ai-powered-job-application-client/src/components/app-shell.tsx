import type { ReactNode } from "react";
import SearchDialog from "./search-dialog";
import Sidebar from "./sidebar";
import Topbar from "./topbar";
import BottomNav from "./bottom-nav";
import MobileDrawer from "./mobile-nav";

/**
 * Shared responsive app shell: desktop sidebar + topbar, mobile bottom nav
 * and slide-over drawer, plus the global search modal. Each route supplies
 * its own <main> content as children.
 */
export default function AppShell({ children }: { children: ReactNode }) {
  return (
    <>
      {/* App shell root */}
      <div
        id="app-shell"
        className="min-h-screen flex bg-light-background dark:bg-dark-background"
      >
        {/* Desktop sidebar (mobile uses the slide-over drawer instead) */}
        <Sidebar />

        {/* Main column */}
        <div className="flex-1 flex flex-col min-w-0">
          <Topbar />
          {children}
          {/* Mobile fixed bottom navigation */}
          <BottomNav />
        </div>
      </div>

      {/* Global search command modal (closed in static state) */}
      <SearchDialog />

      {/* Mobile slide-over navigation drawer */}
      <MobileDrawer />
    </>
  );
}
