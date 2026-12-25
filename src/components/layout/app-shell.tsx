import Link from "next/link";
import { Suspense, type ReactNode } from "react";
import { Icon } from "@/components/ui/icon";
import { appConfig } from "@/config/app";
import { AccountMenu } from "./account-menu";
import { Brand } from "./brand";
import { NavList } from "./nav-list";
import { PageContext } from "./page-context";
import { SidebarNav } from "./sidebar-nav";
import { SidebarToggle } from "./sidebar-toggle";
import { TabBar } from "./tab-bar";
import { ThemeMenu } from "./theme-menu";

/**
 * Responsive application frame.
 * - Desktop (lg+): sidebar with the studio groups, collapsible to icons
 *   (<html data-sidebar="collapsed">), and a top bar with the page context,
 *   the theme switch and the account menu.
 * - Mobile/tablet: a slim top bar (wordmark, theme, account) and the bottom
 *   tab bar with the (+) Créer button; every page is listed on /tools.
 * No search field: there is no search feature yet.
 */
export function AppShell({ children }: { children: ReactNode }) {
  return (
    <div className="flex min-h-dvh">
      <a
        href="#main-content"
        className="fixed top-3 left-3 z-50 -translate-y-20 rounded-md bg-accent px-4 py-3 text-sm font-medium text-accent-contrast focus:translate-y-0"
      >
        Aller au contenu
      </a>

      <aside className="sticky top-0 hidden h-dvh w-sidebar shrink-0 flex-col border-r border-line bg-surface transition-[width] duration-(--duration-base) ease-standard lg:flex sidebar-collapsed:w-sidebar-collapsed">
        <div className="flex h-topbar items-center border-b border-line px-3 sidebar-collapsed:justify-center sidebar-collapsed:px-0">
          <Brand collapsible />
        </div>
        <nav aria-label="Primary" className="flex-1 overflow-x-hidden overflow-y-auto px-3 py-4 sidebar-collapsed:px-2">
          <Suspense fallback={<NavList activePath={null} collapsible />}>
            <SidebarNav collapsible />
          </Suspense>
        </nav>
        <div className="flex flex-col gap-1 border-t border-line px-3 py-3 sidebar-collapsed:items-center sidebar-collapsed:px-2">
          <Link
            href="/design"
            title="Système de design"
            className="flex min-h-10 items-center gap-3 rounded-md px-3 text-sm text-fg-subtle transition-colors hover:bg-surface-hover hover:text-fg sidebar-collapsed:justify-center sidebar-collapsed:px-0 sidebar-collapsed:w-10"
          >
            <Icon name="swatch" size={18} className="shrink-0" />
            <span className="sidebar-collapsed:sr-only">Système de design</span>
          </Link>
          <p className="px-3 pt-1 font-mono text-2xs text-fg-subtle sidebar-collapsed:hidden">
            v{appConfig.version} · étape {appConfig.roadmapPhase} de la feuille de route
          </p>
        </div>
      </aside>

      <div className="flex min-w-0 flex-1 flex-col">
        <header className="sticky top-0 z-30 flex h-topbar items-center gap-1 border-b border-line bg-canvas/85 px-2 backdrop-blur-md lg:px-3">
          {/* Phones: the tab bar and the Outils page replace the navigation drawer. */}
          <div className="pl-2 lg:hidden">
            <Brand />
          </div>
          <div className="hidden lg:block">
            <SidebarToggle />
          </div>
          <div className="hidden min-w-0 flex-1 pl-1 lg:block">
            <Suspense fallback={null}>
              <PageContext />
            </Suspense>
          </div>
          <div className="ml-auto flex min-w-0 items-center gap-1">
            <ThemeMenu />
            <AccountMenu className="max-w-[45vw]" />
          </div>
        </header>

        <main id="main-content" tabIndex={-1} className="flex-1 outline-none">
          {children}
        </main>
        <Suspense fallback={null}>
          <TabBar />
        </Suspense>
      </div>
    </div>
  );
}
