import type { Metadata } from "next";
import { WorkflowStudioView } from "@/modules/workflow-studio/components/workflow-studio-view";

export const metadata: Metadata = { title: "Workflow Studio", description: "Node workflows that process your images for real and save the results to your library." };

/** Static route: takes precedence over the /[module] status page for this module. */
export default function WorkflowStudioPage() {
  return <WorkflowStudioView />;
}
