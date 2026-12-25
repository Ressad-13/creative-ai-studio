"use client";

import Link from "next/link";
import { Suspense, useCallback, useEffect, useRef, useState } from "react";
import { Button } from "@/components/ui/button";
import { Icon } from "@/components/ui/icon";
import { Brand } from "./brand";
import { NavList } from "./nav-list";
import { SidebarNav } from "./sidebar-nav";

/**
 * Mobile navigation drawer built on the native <dialog> element, which
 * provides focus trapping, Escape-to-close and an inert background.
 */
export function MobileNav() {
  const dialogRef = useRef<HTMLDialogElement>(null);
  const [open, setOpen] = useState(false);

  useEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog) return;
    if (open && !dialog.open) dialog.showModal();
    if (!open && dialog.open) dialog.close();
  }, [open]);

  const close = useCallback(() => setOpen(false), []);

  return (
    <>
      <Button
        variant="ghost"
        size="icon"
        aria-label="Ouvrir la navigation"
        aria-haspopup="dialog"
        aria-expanded={open}
        onClick={() => setOpen(true)}
      >
        <Icon name="menu" />
      </Button>

      <dialog
        ref={dialogRef}
        aria-label="Navigation"
        onClose={close}
        onClick={(event) => {
          // Clicking the backdrop (the dialog element itself) closes the drawer.
          if (event.target === event.currentTarget) close();
        }}
        className="fixed inset-y-0 left-0 m-0 h-dvh max-h-none w-[min(20rem,86vw)] max-w-none border-r border-line bg-surface p-0 text-fg backdrop:bg-overlay shadow-overlay open:animate-fade-in"
      >
        <div className="flex h-full flex-col">
          <div className="flex h-topbar items-center justify-between border-b border-line px-3">
            <Brand />
            <Button variant="ghost" size="icon" aria-label="Fermer la navigation" onClick={close}>
              <Icon name="close" />
            </Button>
          </div>
          <nav aria-label="Primary" className="flex-1 overflow-y-auto px-3 py-4">
            <Suspense fallback={<NavList activePath={null} onNavigate={close} />}>
              <SidebarNav onNavigate={close} />
            </Suspense>
          </nav>
          <div className="border-t border-line px-3 py-3">
            <Link
              href="/design"
              onClick={close}
              className="flex min-h-11 items-center gap-3 rounded-md px-3 text-sm text-fg-muted hover:bg-surface-hover hover:text-fg"
            >
              <Icon name="swatch" size={18} />
              Système de design
            </Link>
          </div>
        </div>
      </dialog>
    </>
  );
}
