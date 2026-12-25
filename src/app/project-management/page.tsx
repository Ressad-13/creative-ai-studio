import type { Metadata } from "next";
import { ProjectsView } from "@/modules/projects/components/projects-view";

export const metadata: Metadata = { title: "Projets", description: "Créer, enregistrer et rouvrir des projets." };

/** Static route: takes precedence over the /[module] status page for this module. */
export default function ProjectsPage() {
  return <ProjectsView />;
}
