import type { Metadata } from "next";
import { DesignShowcase } from "./design-showcase";

export const metadata: Metadata = {
  title: "Système de design",
  description: "Jetons et composants de l'interface de Creative AI Studio.",
};

/** Review aid: every token and shared component in both themes. Demo values are labelled as examples. */
export default function DesignPage() {
  return <DesignShowcase />;
}
