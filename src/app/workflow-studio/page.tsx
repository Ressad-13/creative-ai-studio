import type { Metadata } from "next";
import { WorkflowStudioView } from "@/modules/workflow-studio/components/workflow-studio-view";

export const metadata: Metadata = { title: "Automatisations", description: "Chaînes de traitements qui modifient vraiment tes images et enregistrent les résultats dans ta bibliothèque." };

/** Static route: takes precedence over the /[module] status page for this module. */
export default function WorkflowStudioPage() {
  return <WorkflowStudioView />;
}
