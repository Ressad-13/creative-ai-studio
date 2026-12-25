import type { Metadata } from "next";
import { PhotoProjectsView } from "@/modules/photo-studio/components/photo-projects-view";

export const metadata: Metadata = { title: "Étalonnage", description: "Roues de couleur, LUT et scopes pour tes photos." };

/** Static route: takes precedence over the /[module] status page for this module. */
export default function ColorGradingPage() {
  return (
    <PhotoProjectsView
      title="Étalonnage"
      description="Roues de couleur pour les ombres, les tons moyens et les hautes lumières, looks intégrés et tes propres LUT .cube, avec histogramme, forme d'onde et vecteurscope. Choisis un projet photo ; les clips vidéo s'étalonnent dans le studio vidéo."
      returnPath="/color-grading"
      tool="grade"
    />
  );
}
