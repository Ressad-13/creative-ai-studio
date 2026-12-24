import type { Metadata } from "next";
import { ToolsView } from "@/modules/tools/tools-view";

export const metadata: Metadata = {
  title: "Outils",
  description: "Tous les outils de Creative AI Studio.",
};

export default function ToolsPage() {
  return <ToolsView />;
}
