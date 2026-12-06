import type { IconName } from "@/components/ui/icon";
import { moduleGroupLabels, modules } from "@/config/modules";
import type { ModuleGroup, ModuleStatus } from "@/types/module";

export interface NavItem {
  href: string;
  label: string;
  icon: IconName;
  /** Undefined for routes that are not tied to a module (e.g. the dashboard). */
  status?: ModuleStatus;
}

export interface NavSection {
  id: ModuleGroup;
  label: string;
  items: NavItem[];
}

const sectionOrder: ModuleGroup[] = ["workspace", "create", "generate", "manage", "system"];

/** Navigation derived from the module registry so both never drift apart. */
export const navigation: NavSection[] = sectionOrder.map((group) => ({
  id: group,
  label: moduleGroupLabels[group],
  items:
    group === "workspace"
      ? [{ href: "/", label: "Dashboard", icon: "dashboard" }]
      : modules
          .filter((module) => module.group === group)
          .map((module) => ({
            href: `/${module.id}`,
            label: module.name,
            icon: module.icon,
            status: module.status,
          })),
}));

export function isActivePath(pathname: string, href: string): boolean {
  return href === "/" ? pathname === "/" : pathname === href || pathname.startsWith(`${href}/`);
}
