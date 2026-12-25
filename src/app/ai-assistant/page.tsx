import type { Metadata } from "next";
import { AssistantView } from "@/modules/ai-assistant/components/assistant-view";

export const metadata: Metadata = { title: "Assistant créatif", description: "Des assistants spécialisés, avec le modèle de langage configuré sur ce serveur." };

/** Static route: takes precedence over the /[module] status page for this module. */
export default function AiAssistantPage() {
  return <AssistantView />;
}
