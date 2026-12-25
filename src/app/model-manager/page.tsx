import type { Metadata } from "next";
import { ModelManagerView } from "@/modules/model-manager/components/model-manager-view";

export const metadata: Metadata = { title: "Outils sur l'appareil", description: "Modèles d'IA libres et gratuits qui tournent sur cet appareil." };

/** Static route: takes precedence over the /[module] status page for this module. */
export default function ModelManagerPage() {
  return <ModelManagerView />;
}
