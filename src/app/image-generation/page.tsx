import type { Metadata } from "next";
import { ImageGenerationView } from "@/modules/image-generation/components/image-generation-view";

export const metadata: Metadata = { title: "Image Generation", description: "Text-to-image generation with the engine configured on this server." };

/** Static route: takes precedence over the /[module] status page for this module. */
export default function ImageGenerationPage() {
  return <ImageGenerationView />;
}
