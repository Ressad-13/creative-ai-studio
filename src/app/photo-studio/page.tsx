import type { Metadata } from "next";
import { PhotoProjectsView } from "@/modules/photo-studio/components/photo-projects-view";

export const metadata: Metadata = { title: "Studio photo", description: "Retouche photo non destructive." };

/** Static route: takes precedence over the /[module] status page for this module. */
export default function PhotoStudioPage() {
  return <PhotoProjectsView />;
}
