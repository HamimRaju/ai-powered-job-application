'use client';

import { useState, type ReactNode } from "react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { BrandIcon, ChevronsUpDownIcon, PanelIcon } from "./icons";
import { isNavActive, utilityNav, workspaceNav } from "./nav-items";
import { authClient } from "@/lib/auth-client";

function initialsOf(name: string | null | undefined, email: string | null | undefined): string {
  const source = (name ?? email ?? "").trim();
  if (!source) return "?";
  const parts = source.split(/\s+/).filter(Boolean);
  if (parts.length >= 2) return `${parts[0][0]}${parts[1][0]}`.toUpperCase();
  return source.slice(0, 2).toUpperCase();
}

function SidebarTooltip({ children }: { children: ReactNode }) {
  return (
    <span
      role="tooltip"
      className="hidden pointer-events-none absolute left-full ml-sm px-sm py-xs rounded bg-light-inverse-surface dark:bg-dark-inverse-surface text-light-inverse-on-surface dark:text-dark-inverse-on-surface font-label text-label-sm whitespace-nowrap opacity-0 group-hover:opacity-100 group-focus-visible:opacity-100 transition-opacity duration-state-change shadow-md z-50"
    >
      {children}
    </span>
  );
}

const activeItemClass =
  "bg-light-surface-container-lowest dark:bg-dark-surface-container-high border border-light-outline-variant dark:border-dark-outline-variant text-light-on-surface dark:text-dark-on-surface shadow-xs";
const inactiveItemClass =
  "text-light-on-surface-variant dark:text-dark-on-surface-variant hover:bg-light-surface-container dark:hover:bg-dark-surface-container hover:text-light-on-surface dark:hover:text-dark-on-surface transition-colors duration-state-change";
const itemBaseClass =
  "group relative flex items-center justify-between px-sm py-sm rounded focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-light-primary";

export default function Sidebar() {
  const [collapsed, setCollapsed] = useState(false);
  const pathname = usePathname();
  const { data: session } = authClient.useSession();
  const displayName = session?.user?.name ?? session?.user?.email ?? "Account";
  const initials = initialsOf(session?.user?.name, session?.user?.email);

  return (
    <aside
      id="app-sidebar"
      aria-label="Primary navigation"
      className={`hidden lg:flex shrink-0 min-h-screen bg-light-surface-container-low dark:bg-dark-surface-container-low border-r border-light-outline-variant dark:border-dark-outline-variant flex-col justify-between transition-all duration-surface-enter ease-surface-enter ${
        collapsed ? "w-16" : "w-60"
      }`}
    >
      {/* Top brand + primary nav */}
      <div className="flex flex-col gap-md p-md">
        <div className="flex items-center justify-between h-9 px-sm">
          <Link
            href="/"
            className="flex items-center gap-sm rounded focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-light-primary"
          >
            <span className="w-6 h-6 rounded bg-light-primary dark:bg-dark-primary text-light-on-primary dark:text-dark-on-primary flex items-center justify-center shrink-0">
              <BrandIcon className="w-3.5 h-3.5" />
            </span>
            {!collapsed && (
              <span className="font-title text-title-md text-light-on-surface dark:text-dark-on-surface tracking-tight">
                CareerPilot AI
              </span>
            )}
          </Link>
          <button
            id="sidebar-collapse-btn"
            type="button"
            onClick={() => setCollapsed((prev) => !prev)}
            aria-label="Collapse sidebar"
            aria-expanded={!collapsed}
            className="hidden lg:inline-flex items-center justify-center w-7 h-7 rounded text-light-on-surface-variant dark:text-dark-on-surface-variant hover:bg-light-surface-container dark:hover:bg-dark-surface-container hover:text-light-on-surface dark:hover:text-dark-on-surface focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-light-primary transition-colors duration-state-change"
          >
            <PanelIcon className="w-4 h-4" />
          </button>
        </div>

        <nav className="flex flex-col gap-xs" aria-label="Workspace">
          {workspaceNav.map((item) => {
            const active = isNavActive(item.href, pathname);
            const itemClassName = `${itemBaseClass} ${
              active ? activeItemClass : inactiveItemClass
            }`;
            const content = (
              <>
                <span className="flex items-center gap-sm min-w-0">
                  <span
                    className={
                      active
                        ? "shrink-0 text-light-primary dark:text-dark-primary"
                        : "shrink-0"
                    }
                  >
                    {item.icon}
                  </span>
                  {!collapsed && (
                    <span className="font-label text-label-lg">{item.label}</span>
                  )}
                </span>
                {!collapsed && item.badge ? (
                  <span className="font-mono text-mono-sm tabular-nums text-light-on-surface-variant dark:text-dark-on-surface-variant">
                    {item.badge}
                  </span>
                ) : null}
                {!collapsed && item.dot ? (
                  <span
                    className="w-1.5 h-1.5 rounded-full bg-light-primary dark:bg-dark-primary"
                    aria-label="2 due today"
                  />
                ) : null}
                <SidebarTooltip>{item.tooltip}</SidebarTooltip>
              </>
            );
            return item.href.startsWith("/") ? (
              <Link
                key={item.label}
                href={item.href}
                data-nav-item={item.label}
                aria-current={active ? "page" : undefined}
                className={itemClassName}
              >
                {content}
              </Link>
            ) : (
              <a
                key={item.label}
                href={item.href}
                data-nav-item={item.label}
                aria-current={active ? "page" : undefined}
                className={itemClassName}
              >
                {content}
              </a>
            );
          })}
        </nav>
      </div>

      {/* Bottom utility nav + user profile */}
      <div className="flex flex-col gap-sm p-md border-t border-light-outline-variant dark:border-dark-outline-variant">
        <nav className="flex flex-col gap-xs" aria-label="Account & preferences">
          {utilityNav.map((item) => {
            const active = isNavActive(item.href, pathname);
            const className = `group relative flex items-center gap-sm px-sm py-sm rounded focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-light-primary ${
              active ? activeItemClass : inactiveItemClass
            }`;
            return item.href.startsWith("/") ? (
              <Link
                key={item.label}
                href={item.href}
                data-nav-item={item.label}
                aria-current={active ? "page" : undefined}
                className={className}
              >
                {item.icon}
                {!collapsed && (
                  <span className="font-label text-label-lg">{item.label}</span>
                )}
                <SidebarTooltip>{item.tooltip}</SidebarTooltip>
              </Link>
            ) : (
              <a
                key={item.label}
                href={item.href}
                data-nav-item={item.label}
                aria-current={active ? "page" : undefined}
                className={className}
              >
                {item.icon}
                {!collapsed && (
                  <span className="font-label text-label-lg">{item.label}</span>
                )}
                <SidebarTooltip>{item.tooltip}</SidebarTooltip>
              </a>
            );
          })}
        </nav>

        <Link
          id="sidebar-user-btn"
          href="/profile"
          aria-label="Profile & base resume"
          className="w-full flex items-center justify-between gap-sm p-sm rounded bg-light-surface-container-lowest dark:bg-dark-surface-container border border-light-outline-variant dark:border-dark-outline-variant hover:bg-light-surface-container dark:hover:bg-dark-surface-container-high focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-light-primary transition-colors duration-state-change text-left"
        >
          <span className="flex items-center gap-sm min-w-0">
            <span className="w-7 h-7 rounded-full bg-light-primary-container dark:bg-dark-primary-container text-light-on-primary-container dark:text-dark-on-primary-container flex items-center justify-center shrink-0">
              <span className="font-label text-label-md">{initials}</span>
            </span>
            {!collapsed && (
              <span className="flex flex-col min-w-0">
                <span className="font-label text-label-md text-light-on-surface dark:text-dark-on-surface truncate">
                  {displayName}
                </span>
                <span className="font-label text-label-sm text-light-on-surface-variant dark:text-dark-on-surface-variant">
                  Private workspace
                </span>
              </span>
            )}
          </span>
          {!collapsed && (
            <ChevronsUpDownIcon className="w-4 h-4 shrink-0 text-light-on-surface-variant dark:text-dark-on-surface-variant" />
          )}
        </Link>
      </div>
    </aside>
  );
}
