import { Suspense, type ReactNode } from "react";
import { AccountLink } from "@/components/auth/account-link";
import { appConfig } from "@/config/app";
import { Brand } from "./brand";
import { MobileNav } from "./mobile-nav";
import { NavList } from "./nav-list";
import { SidebarNav } from "./sidebar-nav";

/**
 * Responsive application frame.
 * - Desktop (lg+): persistent sidebar.
 * - Mobile/tablet: top bar with a navigation drawer.
 */
export function AppShell({ children }: { children: ReactNode }) {
  return (
    <div className="flex min-h-dvh">
      <a
        href="#main-content"
        className="fixed top-3 left-3 z-50 -translate-y-20 rounded-md bg-accent px-4 py-3 text-sm font-medium text-accent-contrast focus:translate-y-0"
      >
        Skip to content
      </a>

      <aside className="sticky top-0 hidden h-dvh w-sidebar shrink-0 flex-col border-r border-line bg-surface lg:flex">
        <div className="flex h-topbar items-center border-b border-line px-3">
          <Brand />
        </div>
        <nav aria-label="Primary" className="flex-1 overflow-y-auto px-3 py-4">
          <Suspense fallback={<NavList activePath={null} />}>
            <SidebarNav />
          </Suspense>
        </nav>
        <div className="border-t border-line px-3 py-2">
          <AccountLink />
        </div>
        <div className="border-t border-line px-4 py-3 text-[11px] text-fg-subtle">
          <p>
            Roadmap phase {appConfig.roadmapPhase} · Foundation
          </p>
        </div>
      </aside>

      <div className="flex min-w-0 flex-1 flex-col">
        <header className="sticky top-0 z-30 flex h-topbar items-center gap-2 border-b border-line bg-canvas/85 px-2 backdrop-blur-md lg:hidden">
          <MobileNav />
          <Brand />
          <AccountLink compact className="ml-auto max-w-[45%]" />
        </header>

        <main id="main-content" tabIndex={-1} className="flex-1 outline-none">
          {children}
        </main>
      </div>
    </div>
  );
}
