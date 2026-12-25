import type { Metadata } from "next";
import { ExportCenterView } from "@/modules/export-center/components/export-center-view";

export const metadata: Metadata = { title: "Exporter", description: "Exporte photos, vidéos et sons avec des préréglages, dans une file d'attente." };

/** Static route: takes precedence over the /[module] status page for this module. */
export default function ExportCenterPage() {
  return <ExportCenterView />;
}
