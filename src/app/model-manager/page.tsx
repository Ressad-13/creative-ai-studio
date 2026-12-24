import type { Metadata } from "next";
import { ModelManagerView } from "@/modules/model-manager/components/model-manager-view";

export const metadata: Metadata = { title: "AI Model Manager", description: "Free open-source AI models that run on this device." };

/** Static route: takes precedence over the /[module] status page for this module. */
export default function ModelManagerPage() {
  return <ModelManagerView />;
}
