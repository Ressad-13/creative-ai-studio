import type { Metadata } from "next";
import { DesignShowcase } from "./design-showcase";

export const metadata: Metadata = {
  title: "Design system",
  description: "Tokens and components of the Creative AI Studio interface.",
};

/** Review aid: every token and shared component in both themes. Demo values are labelled as examples. */
export default function DesignPage() {
  return <DesignShowcase />;
}
