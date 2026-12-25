import type { Metadata } from "next";
import { AudioProjectsView } from "@/modules/audio-studio/components/audio-projects-view";

export const metadata: Metadata = { title: "Studio audio", description: "Montage audio non destructif." };

/** Static route: takes precedence over the /[module] status page for this module. */
export default function AudioStudioPage() {
  return <AudioProjectsView />;
}
