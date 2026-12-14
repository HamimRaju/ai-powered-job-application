"use client";

import { useRef } from "react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { CloseIcon, MenuIcon, MoreIcon } from "./icons";
import { isNavActive, utilityNav, workspaceNav } from "./nav-items";

const drawerLinkBase =
  "px-sm py-sm rounded text-label-lg font-label focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-light-primary transition-colors duration-state-change";
const drawerActiveClass =
  "bg-light-surface-container-lowest dark:bg-dark-surface-container border border-light-outline-variant dark:border-dark-outline-variant text-light-on-surface dark:text-dark-on-surface";
const drawerInactiveClass =
  "text-light-on-surface-variant dark:text-dark-on-surface-variant hover:bg-light-surface-container dark:hover:bg-dark-surface-container hover:text-light-on-surface dark:hover:text-dark-on-surface";

function openMobileDrawer() {
  const drawer = document.getElementById("mobile-drawer");
  if (drawer instanceof HTMLDialogElement) drawer.showModal();
}

/** Mobile header trigger — opens the slide-over navigation drawer. */
export function MobileMenuButton() {
  return (
    <button
      id="mobile-menu-btn"
      type="button"
      aria-label="Open navigation menu"
      aria-controls="mobile-drawer"
      onClick={openMobileDrawer}
      className="inline-flex items-center justify-center w-8 h-8 rounded border border-light-outline-variant dark:border-dark-outline-variant text-light-on-surface-variant dark:text-dark-on-surface-variant hover:bg-light-surface-container-low dark:hover:bg-dark-surface-container focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-light-primary transition-colors duration-state-change"
    >
      <MenuIcon className="w-4 h-4" />
    </button>
  );
}

/** Bottom navigation "More" trigger — opens the slide-over navigation drawer. */
export function MobileMoreButton() {
  return (
    <button
      id="mobile-more-btn"
      type="button"
      aria-label="More navigation"
      aria-controls="mobile-drawer"
      onClick={openMobileDrawer}
      className="flex flex-col items-center justify-center gap-xs py-xs rounded text-light-on-surface-variant dark:text-dark-on-surface-variant hover:text-light-on-surface dark:hover:text-dark-on-surface focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-light-primary transition-colors duration-state-change"
    >
      <MoreIcon className="w-4 h-4" />
      <span className="font-label text-label-sm">More</span>
    </button>
  );
}

/** Slide-over full navigation drawer (mobile only). Rendered as a native <dialog>. */
export default function MobileDrawer() {
  const ref = useRef<HTMLDialogElement>(null);
  const pathname = usePathname();
  const close = () => ref.current?.close();

  return (
    <dialog
      id="mobile-drawer"
      ref={ref}
      aria-label="Full navigation"
      onClick={(e) => {
        // Clicks on the backdrop target the dialog element itself.
        if (e.target === ref.current) close();
      }}
      className="m-0 h-full max-h-none w-72 bg-light-surface-container-low dark:bg-dark-surface-container-low border-r border-light-outline-variant dark:border-dark-outline-variant p-0 backdrop:bg-light-scrim/35"
    >
      <div className="h-full flex flex-col justify-between p-md">
        <div className="flex flex-col gap-md">
          <div className="flex items-center justify-between px-sm py-xs border-b border-light-outline-variant dark:border-dark-outline-variant pb-md">
            <span className="font-title text-title-md text-light-on-surface dark:text-dark-on-surface">
              CareerPilot AI
            </span>
            <button
              id="close-drawer-btn"
              type="button"
              aria-label="Close menu"
              onClick={close}
              className="p-xs rounded text-light-on-surface-variant dark:text-dark-on-surface-variant hover:text-light-on-surface dark:hover:text-dark-on-surface focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-light-primary transition-colors duration-state-change"
            >
              <CloseIcon className="w-4 h-4" />
            </button>
          </div>
          <nav className="flex flex-col gap-xs" aria-label="Workspace">
            {workspaceNav.map((item) => {
              const active = isNavActive(item.href, pathname);
              const linkClassName = `${drawerLinkBase} ${
                active ? drawerActiveClass : drawerInactiveClass
              }`;
              return item.href.startsWith("/") ? (
                <Link
                  key={item.label}
                  href={item.href}
                  aria-current={active ? "page" : undefined}
                  onClick={close}
                  className={linkClassName}
                >
                  {item.label}
                </Link>
              ) : (
                <a
                  key={item.label}
                  href={item.href}
                  aria-current={active ? "page" : undefined}
                  onClick={close}
                  className={linkClassName}
                >
                  {item.label}
                </a>
              );
            })}
          </nav>
        </div>
        <nav
          className="flex flex-col gap-xs border-t border-light-outline-variant dark:border-dark-outline-variant pt-md"
          aria-label="Account & preferences"
        >
          {utilityNav.map((item) => {
            const active = isNavActive(item.href, pathname);
            const linkClassName = `${drawerLinkBase} ${
              active ? drawerActiveClass : drawerInactiveClass
            }`;
            return item.href.startsWith("/") ? (
              <Link
                key={item.label}
                href={item.href}
                aria-current={active ? "page" : undefined}
                onClick={close}
                className={linkClassName}
              >
                {item.label}
              </Link>
            ) : (
              <a
                key={item.label}
                href={item.href}
                aria-current={active ? "page" : undefined}
                onClick={close}
                className={linkClassName}
              >
                {item.label}
              </a>
            );
          })}
        </nav>
      </div>
    </dialog>
  );
}
