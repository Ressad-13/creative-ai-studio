import type { Metadata } from "next";
import { ProjectsView } from "@/modules/projects/components/projects-view";

export const metadata: Metadata = { title: "Projects", description: "Create, save and reopen projects." };

/** Static route: takes precedence over the /[module] status page for this module. */
export default function ProjectsPage() {
  return <ProjectsView />;
}
