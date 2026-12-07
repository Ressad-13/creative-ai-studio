import type { Metadata } from "next";
import { PhotoProjectsView } from "@/modules/photo-studio/components/photo-projects-view";

export const metadata: Metadata = { title: "Photo Studio", description: "Non-destructive photo editing." };

/** Static route: takes precedence over the /[module] status page for this module. */
export default function PhotoStudioPage() {
  return <PhotoProjectsView />;
}
