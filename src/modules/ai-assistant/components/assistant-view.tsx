"use client";

import { DeviceAiSettings, deviceRuntime } from "@/components/pwa/device-ai-settings";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useCallback, useEffect, useMemo, useRef, useState, type FormEvent } from "react";
import { PageContainer, PageHeader } from "@/components/layout/page-header";
import { Alert } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Icon, type IconName } from "@/components/ui/icon";
import { inputClasses } from "@/components/ui/input";
import { Pill, type PillTone } from "@/components/ui/pill";
import { Skeleton } from "@/components/ui/skeleton";
import { useSession } from "@/hooks/use-session";
import { cn } from "@/lib/cn";
import { SessionGate } from "@/modules/projects/components/session-gate";
import { formatDateTime } from "@/modules/projects/format";
import {
  actionLink,
  createAssistantService,
  describeAssistantError,
  MESSAGE_MAX_LENGTH,
  type AgentId,
  type AssistantAction,
  type AssistantMessage,
  type AssistantService,
  type AssistantStatus,
  type Conversation,
} from "@/services/assistant/assistant-api";

export const assistantRoute = "/ai-assistant";

/** /ai-assistant: the AI Creative Director, through the server's language model, or an honest "not configured". */
export function AssistantView() {
  return (
    <PageContainer>
      <PageHeader
        eyebrow="Generate"
        title="AI Creative Director"
        description="Plan your projects with specialised agents. They answer with the language model configured on this server and only propose actions: nothing runs until you confirm it."
      />
      <SessionGate returnPath={assistantRoute}>{() => <WithService />}</SessionGate>
    </PageContainer>
  );
}

function WithService() {
  const { manager } = useSession();
  const service = useMemo(() => (manager ? createAssistantService(manager) : null), [manager]);
  if (!service) return <Skeleton className="h-40" />;
  return <Assistant service={service} />;
}

type StatusState = { status: "loading" } | { status: "error"; message: string } | { status: "ready"; value: AssistantStatus };

function Assistant({ service }: { service: AssistantService }) {
  const [state, setState] = useState<StatusState>({ status: "loading" });
  const [attempt, setAttempt] = useState(0);
  const [conversations, setConversations] = useState<Conversation[]>([]);
  const [active, setActive] = useState<string | null>(null);
  const [agent, setAgent] = useState<AgentId>("director");
  const [startError, setStartError] = useState<string | null>(null);
  const [starting, setStarting] = useState(false);
  const [opening, setOpening] = useState<string | null>(null);

  useEffect(() => {
    const controller = new AbortController();
    service.status(controller.signal).then(
      (value) => setState({ status: "ready", value }),
      (error: unknown) => !controller.signal.aborted && setState({ status: "error", message: describeAssistantError(error).message }),
    );
    service.conversations(controller.signal).then(setConversations, () => undefined);
    return () => controller.abort();
  }, [service, attempt]);

  const recheck = () => {
    setState({ status: "loading" });
    setAttempt((value) => value + 1);
  };

  async function start(firstMessage?: string) {
    if (starting) return;
    setStarting(true);
    setStartError(null);
    try {
      const conversation = await service.start(agent);
      setConversations((list) => [conversation, ...list]);
      setOpening(firstMessage ?? null);
      setActive(conversation.id);
    } catch (error) {
      const described = describeAssistantError(error);
      setStartError(described.message);
      if (described.unavailable) recheck();
    } finally {
      setStarting(false);
    }
  }

  async function remove(id: string) {
    try {
      await service.remove(id);
      setConversations((list) => list.filter((item) => item.id !== id));
      if (active === id) setActive(null);
    } catch (error) {
      setStartError(describeAssistantError(error).message);
    }
  }

  if (state.status === "loading") {
    return (
      <div role="status" aria-live="polite" className="flex flex-col gap-3">
        <span className="sr-only">Checking whether the assistant is configured…</span>
        <Skeleton className="h-24" />
      </div>
    );
  }
  if (state.status === "error") {
    return (
      <div className="flex flex-col items-start gap-3">
        <Alert tone="danger" title="We could not check the assistant">
          {state.message}
        </Alert>
        <Button variant="secondary" onClick={recheck}>
          Try again
        </Button>
      </div>
    );
  }

  const status = state.value;
  const agents = status.agents;
  const agentName = (id: AgentId) => agents.find((item) => item.id === id)?.name ?? id;

  return (
    <div className="grid gap-6 lg:grid-cols-[minmax(0,18rem)_minmax(0,1fr)]">
      <aside className="flex flex-col gap-4 self-start">
        {status.configured ? (
          <section aria-labelledby="new-title" className="flex flex-col gap-3 rounded-lg border border-line bg-surface p-4">
            <h2 id="new-title" className="text-sm font-semibold text-fg">
              New conversation
            </h2>
            <fieldset className="flex flex-col gap-1">
              <legend className="sr-only">Agent</legend>
              {agents.map((item) => (
                <label key={item.id} className="flex min-h-11 cursor-pointer items-start gap-2 rounded-md px-2 py-2 hover:bg-surface-hover">
                  <input type="radio" name="agent" value={item.id} checked={agent === item.id} onChange={() => setAgent(item.id)} className="mt-0.5 h-5 w-5 accent-[var(--accent)]" />
                  <span className="flex flex-col">
                    <span className="text-sm font-medium text-fg">{item.name}</span>
                    <span className="text-xs text-fg-muted">{item.description}</span>
                  </span>
                </label>
              ))}
            </fieldset>
            <Button onClick={() => void start()} aria-disabled={starting || undefined}>
              <Icon name="plus" size={18} />
              {starting ? "Starting…" : "Start"}
            </Button>
            <p className="text-xs text-fg-muted">Model on this server: {status.providers.join(", ")}</p>
          </section>
        ) : (
          <NotConfigured status={status} onRecheck={recheck} />
        )}
        {startError && (
          <Alert tone="danger" title="Not done">
            {startError}
          </Alert>
        )}
        <section aria-labelledby="history-title" className="flex flex-col gap-2">
          <h2 id="history-title" className="text-sm font-semibold text-fg">
            Your conversations
          </h2>
          {conversations.length === 0 ? (
            <p className="text-sm text-fg-muted">No conversation yet.</p>
          ) : (
            <ul aria-label="Conversations" className="flex flex-col gap-1">
              {conversations.map((item) => (
                <li key={item.id} className="flex items-center gap-1" data-testid="conversation-item">
                  <button
                    type="button"
                    onClick={() => setActive(item.id)}
                    aria-current={active === item.id || undefined}
                    className={cn("flex min-h-11 flex-1 flex-col items-start rounded-md px-2 py-1 text-left hover:bg-surface-hover", active === item.id && "bg-surface-hover")}
                  >
                    <span className="line-clamp-1 text-sm text-fg">{item.title}</span>
                    <span className="text-xs text-fg-muted">
                      {agentName(item.agent)} · {formatDateTime(item.updated_at)}
                    </span>
                  </button>
                  <Button variant="ghost" onClick={() => void remove(item.id)} aria-label={`Delete the conversation ${item.title}`}>
                    <Icon name="trash" size={16} />
                  </Button>
                </li>
              ))}
            </ul>
          )}
        </section>
      </aside>
      {active ? (
        <Chat key={active} service={service} conversationId={active} configured={status.configured} firstMessage={opening} onFirstMessageSent={() => setOpening(null)} onTitle={(title) => setConversations((list) => list.map((item) => (item.id === active ? { ...item, title } : item)))} />
      ) : (
        <AiLabHome configured={status.configured} agentName={agentName(agent)} starting={starting} onAsk={(text) => void start(text)} />
      )}
    </div>
  );
}

function NotConfigured({ status, onRecheck }: { status: AssistantStatus; onRecheck: () => void }) {
  if (deviceRuntime) {
    return (
      <section className="flex flex-col items-start gap-3" data-testid="assistant-unavailable">
        <Alert tone="info" title="Assistant not set up in this app yet">
          Choose an AI service below to talk with the assistant. No answer is simulated.
        </Alert>
        <DeviceAiSettings onChange={onRecheck} />
      </section>
    );
  }
  return (
    <section className="flex flex-col items-start gap-3" data-testid="assistant-unavailable">
      <Alert tone="info" title="Assistant not configured">
        {status.message} No answer is simulated. To use it, run a free local model with Ollama and set these variables on the backend:
      </Alert>
      <pre className="w-full overflow-x-auto rounded-md bg-surface-sunken p-3 text-xs text-fg">
        {["ollama pull llama3.1", ...status.setup.map((name) => `${name}=${name.endsWith("URL") ? "http://127.0.0.1:11434" : "llama3.1"}`)].join("\n")}
      </pre>
      <Button variant="secondary" onClick={onRecheck}>
        <Icon name="refresh" size={18} />
        Check again
      </Button>
    </section>
  );
}

type ChatState = { status: "loading" } | { status: "error"; message: string } | { status: "ready"; messages: AssistantMessage[] };

function Chat({
  service,
  conversationId,
  configured,
  firstMessage = null,
  onFirstMessageSent,
  onTitle,
}: {
  service: AssistantService;
  conversationId: string;
  configured: boolean;
  firstMessage?: string | null;
  onFirstMessageSent?: () => void;
  onTitle: (title: string) => void;
}) {
  const [state, setState] = useState<ChatState>({ status: "loading" });
  const [draft, setDraft] = useState("");
  const [sending, setSending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const endRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const controller = new AbortController();
    service.conversation(conversationId, controller.signal).then(
      (detail) => setState({ status: "ready", messages: detail.messages }),
      (failure: unknown) => !controller.signal.aborted && setState({ status: "error", message: describeAssistantError(failure).message }),
    );
    return () => controller.abort();
  }, [service, conversationId]);

  const messageCount = state.status === "ready" ? state.messages.length : 0;
  useEffect(() => {
    endRef.current?.scrollIntoView?.({ block: "end" });
  }, [messageCount]);

  const replaceMessage = useCallback((message: AssistantMessage) => {
    setState((current) => (current.status === "ready" ? { ...current, messages: current.messages.map((item) => (item.id === message.id ? message : item)) } : current));
  }, []);

  async function sendContent(content: string) {
    if (sending) return;
    if (!content) {
      setError("Write a message first.");
      return;
    }
    if (content.length > MESSAGE_MAX_LENGTH) {
      setError(`A message can be at most ${MESSAGE_MAX_LENGTH} characters.`);
      return;
    }
    setSending(true);
    setError(null);
    try {
      const exchange = await service.send(conversationId, content);
      setState((current) => (current.status === "ready" ? { ...current, messages: [...current.messages, exchange.user_message, exchange.reply] } : current));
      if (messageCount === 0) onTitle(content.slice(0, 120));
      setDraft("");
    } catch (failure) {
      setError(describeAssistantError(failure).message);
    } finally {
      setSending(false);
    }
  }

  async function send(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    await sendContent(draft.trim());
  }

  // A message typed on the AI Lab home screen is sent once the new conversation is loaded.
  const firstSent = useRef(false);
  const ready = state.status === "ready";
  useEffect(() => {
    if (!ready || !firstMessage || firstSent.current) return;
    firstSent.current = true;
    onFirstMessageSent?.();
    void sendContent(firstMessage);
    // sendContent reads the latest state; this runs once per conversation.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ready, firstMessage]);

  return (
    <section aria-label="Conversation" className="flex min-w-0 flex-col gap-3">
      {state.status === "loading" && <Skeleton className="h-40" />}
      {state.status === "error" && (
        <Alert tone="danger" title="This conversation could not be loaded">
          {state.message}
        </Alert>
      )}
      {state.status === "ready" && (
        <ol aria-label="Messages" className="flex flex-col gap-3">
          {state.messages.length === 0 && <li className="text-sm text-fg-muted">Describe your project or ask a question.</li>}
          {state.messages.map((message) => (
            <li key={message.id} data-testid={`message-${message.role}`} className={cn("flex flex-col gap-2 rounded-lg border p-3", message.role === "user" ? "self-end border-line bg-accent-soft" : "border-line bg-surface")}>
              <span className="text-xs text-fg-muted">{message.role === "user" ? "You" : `Assistant · ${message.provider ?? "model"}`}</span>
              {message.content && <p className="text-sm whitespace-pre-wrap break-words text-fg">{message.content}</p>}
              {message.actions.map((action) => (
                <ActionCard key={action.id} action={action} service={service} conversationId={conversationId} onChange={replaceMessage} />
              ))}
            </li>
          ))}
        </ol>
      )}
      <div ref={endRef} />
      {configured ? (
        <form onSubmit={send} className="flex flex-col gap-2" aria-label="Send a message">
          <label htmlFor="assistant-message" className="sr-only">
            Message
          </label>
          <textarea
            id="assistant-message"
            rows={3}
            value={draft}
            onChange={(event) => setDraft(event.target.value)}
            placeholder="Describe your idea…"
            className={cn(inputClasses.replace("h-11 ", ""), "min-h-24 py-2")}
          />
          {error && (
            <Alert tone="danger" title="Not sent">
              {error}
            </Alert>
          )}
          <Button type="submit" className="self-end" aria-disabled={sending || undefined}>
            <Icon name="sparkles" size={18} />
            {sending ? "Waiting for the model…" : "Send"}
          </Button>
        </form>
      ) : (
        <p className="text-sm text-fg-muted">The assistant is not configured: this conversation is read-only.</p>
      )}
    </section>
  );
}

const actionStatus: Record<AssistantAction["status"], { label: string; tone: PillTone }> = {
  proposed: { label: "Waiting for your decision", tone: "info" },
  done: { label: "Done", tone: "success" },
  rejected: { label: "Rejected", tone: "neutral" },
  failed: { label: "Failed", tone: "danger" },
  invalid: { label: "Invalid proposal", tone: "warning" },
};

function ActionCard({ action, service, conversationId, onChange }: { action: AssistantAction; service: AssistantService; conversationId: string; onChange: (message: AssistantMessage) => void }) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const view = actionStatus[action.status];
  const link = action.status === "done" ? actionLink(action) : null;

  async function decide(decision: "confirm" | "reject") {
    if (busy) return;
    setBusy(true);
    setError(null);
    try {
      const message = await service.decide(conversationId, action.id, decision);
      onChange(message);
      const updated = message.actions.find((item) => item.id === action.id);
      if (decision === "confirm" && updated?.status === "done" && updated.tool === "open_studio") {
        const href = actionLink(updated);
        if (href) router.push(href);
      }
    } catch (failure) {
      setError(describeAssistantError(failure).message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="flex flex-col gap-2 rounded-md border border-line-strong p-3" data-testid="assistant-action">
      <div className="flex flex-wrap items-center gap-2">
        <span className="text-sm font-medium text-fg">{action.summary}</span>
        <Pill tone={view.tone}>{view.label}</Pill>
      </div>
      {action.error && <p className="text-sm text-danger">{action.error}</p>}
      {link && (
        <Link href={link} className="inline-flex min-h-11 items-center gap-2 self-start text-sm text-accent underline-offset-4 hover:underline">
          <Icon name="external" size={16} />
          Open
        </Link>
      )}
      {action.status === "proposed" && (
        <div className="flex flex-wrap gap-2">
          <Button onClick={() => void decide("confirm")} aria-disabled={busy || undefined} aria-label={`Confirm: ${action.summary}`}>
            <Icon name="check" size={18} />
            Confirm
          </Button>
          <Button variant="secondary" onClick={() => void decide("reject")} aria-disabled={busy || undefined} aria-label={`Reject: ${action.summary}`}>
            Reject
          </Button>
        </div>
      )}
      {error && <p className="text-sm text-danger">{error}</p>}
    </div>
  );
}

const LAB_SHORTCUTS: readonly { href: string; label: string; icon: IconName }[] = [
  { href: "/photo-studio", label: "Edit a photo", icon: "photo" },
  { href: "/image-generation", label: "Make an image", icon: "sparkles" },
  { href: "/video-studio", label: "New video", icon: "video" },
  { href: "/audio-studio", label: "Clean up audio", icon: "audio" },
];

/**
 * AI Lab home: shortcuts to the studios and one large box to ask the assistant;
 * the message starts a conversation with the chosen agent and is sent at once.
 */
function AiLabHome({ configured, agentName, starting, onAsk }: { configured: boolean; agentName: string; starting: boolean; onAsk: (text: string) => void }) {
  const [text, setText] = useState("");
  const [error, setError] = useState<string | null>(null);
  const submit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const content = text.trim();
    if (!content) return setError("Write what you want to make first.");
    if (content.length > MESSAGE_MAX_LENGTH) return setError(`A message can be at most ${MESSAGE_MAX_LENGTH} characters.`);
    setError(null);
    onAsk(content);
  };
  return (
    <section aria-labelledby="lab-title" className="order-first flex min-w-0 flex-col gap-4 self-start lg:order-none" data-testid="ai-lab">
      <h2 id="lab-title" className="text-2xl font-semibold tracking-tight text-fg">
        What shall we create?
      </h2>
      <ul className="flex flex-wrap gap-2" aria-label="Shortcuts">
        {LAB_SHORTCUTS.map((item) => (
          <li key={item.href}>
            <Link
              href={item.href}
              className="flex min-h-11 items-center gap-2 rounded-full border border-line bg-surface px-4 text-sm text-fg transition-colors duration-(--duration-fast) hover:bg-surface-hover"
            >
              <Icon name={item.icon} size={18} />
              {item.label}
            </Link>
          </li>
        ))}
      </ul>
      {configured ? (
        <form onSubmit={submit} aria-label="Ask the assistant" className="flex flex-col gap-2 rounded-xl border border-line bg-surface p-3 shadow-panel">
          <label htmlFor="lab-prompt" className="sr-only">
            Describe what you want to make
          </label>
          <textarea
            id="lab-prompt"
            rows={4}
            value={text}
            onChange={(event) => setText(event.target.value)}
            placeholder="Describe a project, a look or a video idea…"
            aria-invalid={error ? true : undefined}
            aria-describedby={error ? "lab-error" : undefined}
            className={cn(inputClasses, "min-h-28 resize-y border-0 bg-transparent")}
          />
          {error && (
            <p id="lab-error" className="text-sm text-danger">
              {error}
            </p>
          )}
          <div className="flex items-center justify-between gap-2">
            <span className="text-xs text-fg-muted">Agent: {agentName}</span>
            <Button type="submit" aria-disabled={starting || undefined}>
              <Icon name="arrowRight" size={18} />
              {starting ? "Starting…" : "Ask"}
            </Button>
          </div>
        </form>
      ) : (
        <p className="rounded-lg border border-dashed border-line-strong p-4 text-sm text-fg-muted">Earlier conversations stay readable here.</p>
      )}
    </section>
  );
}
