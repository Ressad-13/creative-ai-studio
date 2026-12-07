import type { Metadata } from "next";
import { MediaLibraryView } from "@/modules/media/components/media-library-view";

/**
 * Static route: takes precedence over the /[module] status page for the
 * media library, which now has a working screen (MED-016, MED-025).
 */
export const metadata: Metadata = {
  title: "Media Library",
  description: "Upload, find, download and delete your photos, videos and audio files.",
};

export default function MediaLibraryPage() {
  return <MediaLibraryView />;
}
