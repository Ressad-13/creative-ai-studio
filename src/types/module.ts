import type { IconName } from "@/components/ui/icon";

/**
 * Implementation status of an application module.
 *
 * Mirrors the status vocabulary of PROJECT_STATUS.md. A module may only be
 * marked "completed" once its real processing engine exists and its tests pass.
 */
export type ModuleStatus =
  | "not_started"
  | "in_progress"
  | "implemented"
  | "testing"
  | "completed"
  | "blocked";

/** Navigation group a module belongs to. */
export type ModuleGroup = "workspace" | "create" | "generate" | "manage" | "system";

export interface ModuleDefinition {
  /** URL segment and stable identifier, e.g. "photo-studio". */
  id: string;
  name: string;
  /** One-line summary used in navigation and cards. */
  summary: string;
  group: ModuleGroup;
  icon: IconName;
  status: ModuleStatus;
  /** Roadmap phase (ROADMAP.md) in which the module is scheduled. */
  roadmapPhase: number;
  /** Planned capabilities, taken from FEATURES.md. Not implemented unless status says so. */
  plannedCapabilities: readonly string[];
  /** Why a blocked module cannot be built now, shown on its page. */
  blocker?: string;
}
