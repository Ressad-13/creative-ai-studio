import type { Metadata } from "next";
import { AssistantView } from "@/modules/ai-assistant/components/assistant-view";

export const metadata: Metadata = { title: "AI Creative Director", description: "Specialised agents powered by the language model configured on this server." };

/** Static route: takes precedence over the /[module] status page for this module. */
export default function AiAssistantPage() {
  return <AssistantView />;
}
