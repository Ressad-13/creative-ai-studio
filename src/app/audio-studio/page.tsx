import type { Metadata } from "next";
import { AudioProjectsView } from "@/modules/audio-studio/components/audio-projects-view";

export const metadata: Metadata = { title: "Audio Studio", description: "Non-destructive audio editing." };

/** Static route: takes precedence over the /[module] status page for this module. */
export default function AudioStudioPage() {
  return <AudioProjectsView />;
}
