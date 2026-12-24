import type { Metadata } from "next";
import { ExportCenterView } from "@/modules/export-center/components/export-center-view";

export const metadata: Metadata = { title: "Export Center", description: "Export photos, videos and sounds with presets, in a queue." };

/** Static route: takes precedence over the /[module] status page for this module. */
export default function ExportCenterPage() {
  return <ExportCenterView />;
}
