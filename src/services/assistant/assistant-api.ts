import { isApiError, type ApiResult, type RequestOptions } from "@/services/api/client";
import { waitAdvice, withRateLimitRetry, type WaitFn } from "@/services/api/rate-limit";
import { isTokenRejection } from "@/services/auth/session-manager";
import type { components } from "@/types/api.generated";

/**
 * AI Creative Director client (/api/v1/assistant): whether the server has a
 * text (LLM) provider, the agents, conversations and the actions the model
 * proposed. An action runs only when the user confirms it (server side).
 */
type Schemas = components["schemas"];
export type AssistantStatus = Schemas["AssistantStatus"];
export type AssistantAgent = Schemas["AssistantAgent"];
export type AgentId = AssistantAgent["id"];
export type Conversation = Schemas["Conversation"];
export type ConversationDetail = Schemas["ConversationDetail"];
export type AssistantMessage = Schemas["AssistantMessage"];
export type AssistantAction = Schemas["AssistantAction"];
export type MessageExchange = Schemas["MessageExchange"];

export interface AssistantRequester {
  authorizedRequest<T = undefined>(path: string, options?: RequestOptions<T>): Promise<ApiResult<T>>;
}

const root = "/api/v1/assistant";
export const assistantPaths = {
  status: `${root}/status`,
  conversations: `${root}/conversations`,
  conversation: (id: string) => `${root}/conversations/${encodeURIComponent(id)}`,
  messages: (id: string) => `${root}/conversations/${encodeURIComponent(id)}/messages`,
  decide: (id: string, actionId: string, decision: "confirm" | "reject") =>
    `${root}/conversations/${encodeURIComponent(id)}/actions/${encodeURIComponent(actionId)}/${decision}`,
} as const;

export const AGENT_IDS = ["director", "photo", "video", "audio", "generation"] as const satisfies readonly AgentId[];
const ACTION_STATUSES = ["proposed", "done", "rejected", "failed", "invalid"] as const satisfies readonly AssistantAction["status"][];
export const MESSAGE_MAX_LENGTH = 4000;

type UnknownRecord = Record<string, unknown>;
const isRecord = (value: unknown): value is UnknownRecord => typeof value === "object" && value !== null && !Array.isArray(value);
const isAgent = (value: unknown): value is AgentId => (AGENT_IDS as readonly unknown[]).includes(value);

function invalid(what: string): never {
  throw new TypeError(`Réponse invalide : ${what}`);
}

export function parseStatus(body: unknown): AssistantStatus {
  if (!isRecord(body) || typeof body.configured !== "boolean" || !Array.isArray(body.agents) || typeof body.message !== "string") invalid("assistant status");
  const agents = body.agents.filter((agent: unknown) => isRecord(agent) && isAgent(agent.id)).map((agent) => {
    const record = agent as UnknownRecord;
    if (typeof record.name !== "string" || typeof record.description !== "string" || !Array.isArray(record.tools)) invalid("assistant agent");
    return {
      id: record.id as AgentId,
      name: record.name,
      description: record.description,
      tools: record.tools.filter(isRecord).map((tool) => ({ name: String(tool.name), description: String(tool.description) })),
    };
  });
  return {
    configured: body.configured,
    providers: Array.isArray(body.providers) ? body.providers.filter((p): p is string => typeof p === "string") : [],
    message: body.message,
    agents,
    setup: Array.isArray(body.setup) ? body.setup.filter((p): p is string => typeof p === "string") : [],
  };
}

export function parseConversation(body: unknown): Conversation {
  if (!isRecord(body) || typeof body.id !== "string" || typeof body.title !== "string" || !isAgent(body.agent) || typeof body.created_at !== "string" || typeof body.updated_at !== "string") {
    invalid("conversation");
  }
  return { id: body.id, title: body.title, agent: body.agent, created_at: body.created_at, updated_at: body.updated_at };
}

export function parseAction(body: unknown): AssistantAction {
  if (
    !isRecord(body) ||
    typeof body.id !== "string" ||
    typeof body.tool !== "string" ||
    !isRecord(body.arguments) ||
    typeof body.summary !== "string" ||
    !(ACTION_STATUSES as readonly unknown[]).includes(body.status)
  ) {
    invalid("assistant action");
  }
  return {
    id: body.id,
    tool: body.tool,
    arguments: body.arguments,
    summary: body.summary,
    status: body.status as AssistantAction["status"],
    result: isRecord(body.result) ? body.result : null,
    error: typeof body.error === "string" ? body.error : null,
  };
}

export function parseMessage(body: unknown): AssistantMessage {
  if (!isRecord(body) || typeof body.id !== "string" || (body.role !== "user" && body.role !== "assistant") || typeof body.content !== "string" || !Array.isArray(body.actions) || typeof body.created_at !== "string") {
    invalid("assistant message");
  }
  return {
    id: body.id,
    role: body.role,
    content: body.content,
    provider: typeof body.provider === "string" ? body.provider : null,
    actions: body.actions.map(parseAction),
    created_at: body.created_at,
  };
}

export function parseConversationDetail(body: unknown): ConversationDetail {
  if (!isRecord(body) || !Array.isArray(body.messages)) invalid("conversation");
  return { ...parseConversation(body), messages: body.messages.map(parseMessage) };
}

export function parseConversationList(body: unknown): Conversation[] {
  if (!isRecord(body) || !Array.isArray(body.items)) invalid("conversation list");
  return body.items.map(parseConversation);
}

export function parseExchange(body: unknown): MessageExchange {
  if (!isRecord(body)) invalid("message exchange");
  return { user_message: parseMessage(body.user_message), reply: parseMessage(body.reply) };
}

/** A link the client may open after a confirmed action (same-origin paths only). */
export function actionLink(action: AssistantAction): string | null {
  const href = action.result?.href;
  return typeof href === "string" && /^\/[a-z0-9-]+$/.test(href) ? href : null;
}

export function createAssistantService(requester: AssistantRequester, options: { wait?: WaitFn } = {}) {
  const read = <T>(path: string, parse: (body: unknown) => T, signal?: AbortSignal) =>
    withRateLimitRetry(async () => (await requester.authorizedRequest(path, { parse, signal })).data, { signal, wait: options.wait });
  return {
    status: (signal?: AbortSignal) => read(assistantPaths.status, parseStatus, signal),
    conversations: (signal?: AbortSignal) => read(assistantPaths.conversations, parseConversationList, signal),
    conversation: (id: string, signal?: AbortSignal) => read(assistantPaths.conversation(id), parseConversationDetail, signal),
    async start(agent: AgentId): Promise<Conversation> {
      return (await requester.authorizedRequest(assistantPaths.conversations, { method: "POST", body: { agent }, parse: parseConversation })).data;
    },
    async send(id: string, content: string): Promise<MessageExchange> {
      return (await requester.authorizedRequest(assistantPaths.messages(id), { method: "POST", body: { content }, parse: parseExchange })).data;
    },
    async decide(id: string, actionId: string, decision: "confirm" | "reject"): Promise<AssistantMessage> {
      return (await requester.authorizedRequest(assistantPaths.decide(id, actionId, decision), { method: "POST", parse: parseMessage })).data;
    },
    async remove(id: string): Promise<void> {
      await requester.authorizedRequest(assistantPaths.conversation(id), { method: "DELETE" });
    },
  };
}

export type AssistantService = ReturnType<typeof createAssistantService>;

export interface AssistantErrorView {
  message: string;
  code?: string;
  unavailable: boolean;
  sessionEnded: boolean;
}

/** User-facing message for an assistant API failure (raw server errors are never shown). */
export function describeAssistantError(error: unknown): AssistantErrorView {
  const view = (message: string, extra: Partial<AssistantErrorView> = {}): AssistantErrorView => ({ message, unavailable: false, sessionEnded: false, ...extra });
  if (!isApiError(error)) return view("Un problème est survenu dans l'app. Recharge la page et réessaie.");
  if (error.kind === "network") return view("Impossible de joindre le serveur. Vérifie ta connexion et réessaie.", { code: "network_error" });
  if (error.kind === "timeout") return view("Le serveur a mis trop de temps à répondre. Réessaie.", { code: "timeout" });
  if (error.kind === "invalid_response") return view("Le serveur a envoyé une réponse inattendue. Réessaie plus tard.");
  if (isTokenRejection(error)) return view("Ta session est terminée. Reconnecte-toi.", { code: "unauthorized", sessionEnded: true });
  switch (error.code) {
    case "assistant_unavailable":
      return view("L'assistant n'est pas configuré sur ce serveur. Rien n'a été envoyé.", { code: error.code, unavailable: true });
    case "assistant_provider_failed":
      return view("Le modèle de langage de ce serveur n'a pas répondu. Ton message n'a pas été enregistré ; réessaie.", { code: error.code });
    case "assistant_quota_exceeded":
      return view("Tu as atteint ton quota d'assistant sur ce serveur pour les dernières 24 heures.", { code: error.code });
    case "action_already_decided":
      return view("Cette action a déjà été décidée.", { code: error.code });
  }
  if (error.status === 404) return view("Cette conversation n'existe plus.", { code: error.code ?? "not_found" });
  if (error.status === 429) return view(`Trop de demandes. ${waitAdvice(error)}`, { code: error.code ?? "too_many_requests" });
  if (error.status === 422) return view("Le message n'a pas été accepté. Vérifie sa longueur et réessaie.", { code: error.code });
  return view("La demande n'a pas pu aboutir. Réessaie.", { code: error.code });
}
