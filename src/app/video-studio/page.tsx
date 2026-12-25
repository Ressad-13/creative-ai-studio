import type { Metadata } from "next";
import { VideoProjectsView } from "@/modules/video-studio/components/video-projects-view";

export const metadata: Metadata = { title: "Studio vidéo", description: "Montage vidéo multipiste." };

/** Static route: takes precedence over the /[module] status page for this module. */
export default function VideoStudioPage() {
  return <VideoProjectsView />;
}
