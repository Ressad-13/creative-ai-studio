import type { Metadata } from "next";
import { ImageGenerationView } from "@/modules/image-generation/components/image-generation-view";

export const metadata: Metadata = { title: "Génération d'images", description: "Génération d'images avec les modèles configurés sur ce serveur." };

/** Static route: takes precedence over the /[module] status page for this module. */
export default function ImageGenerationPage() {
  return <ImageGenerationView />;
}
