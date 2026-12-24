import type { Metadata } from "next";
import { PhotoProjectsView } from "@/modules/photo-studio/components/photo-projects-view";

export const metadata: Metadata = { title: "Color Grading", description: "Colour wheels, LUTs and scopes for your photos." };

/** Static route: takes precedence over the /[module] status page for this module. */
export default function ColorGradingPage() {
  return (
    <PhotoProjectsView
      title="Color Grading"
      description="Colour wheels for shadows, midtones and highlights, built-in looks and your own .cube LUTs, with a histogram, waveform and vectorscope. Pick a photo project; video clips are graded in the Video Studio."
      returnPath="/color-grading"
      tool="grade"
    />
  );
}
