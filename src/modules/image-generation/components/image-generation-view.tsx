"use client";

import Link from "next/link";
import { useCallback, useEffect, useId, useMemo, useRef, useState, type FormEvent } from "react";
import { PageContainer, PageHeader } from "@/components/layout/page-header";
import { Alert } from "@/components/ui/alert";
import { Button, ButtonLink } from "@/components/ui/button";
import { FormField } from "@/components/ui/form-field";
import { Icon } from "@/components/ui/icon";
import { Input, inputClasses } from "@/components/ui/input";
import { Pill, type PillTone } from "@/components/ui/pill";
import { Skeleton } from "@/components/ui/skeleton";
import { useSession } from "@/hooks/use-session";
import { cn } from "@/lib/cn";
import { signInWithReturn } from "@/modules/accounts/routes";
import { formatDateTime } from "@/modules/projects/format";
import { SessionGate } from "@/modules/projects/components/session-gate";
import type { SessionManager } from "@/services/auth/session-manager";
import { createGenerationService, describeGenerationError, type GenerationService } from "@/services/generation/generation-api";
import { isActiveGeneration } from "@/services/generation/parsers";
import {
  ASPECT_RATIOS,
  buildImageRequest,
  emptyImageForm,
  GUIDANCE_RANGE,
  IMAGE_SIZE_RANGE,
  NEGATIVE_PROMPT_MAX_LENGTH,
  PROMPT_MAX_LENGTH,
  promptLength,
  SEED_RANGE,
  STEPS_RANGE,
  type AspectRatio,
  type ImageForm,
  type ImageFormField,
  type SizeMode,
} from "@/services/generation/validation";
import type { Generation, GenerationCapabilities, GenerationStatus } from "@/types/generation";

export const imageGenerationRoute = "/image-generation";
/** Active generations are re-read this often (their real status, from the API). */
export const POLL_INTERVAL_MS = 4000;

/** /image-generation: text-to-image requests on servers that have an engine; a clear message otherwise. */
export function ImageGenerationView() {
  return (
    <PageContainer>
      <PageHeader
        eyebrow="Generate"
        title="Image Generation"
        description="Text-to-image generation with the engine configured on this server. Results are real outputs of that engine, saved to your media library; nothing is simulated."
      />
      <SessionGate returnPath={imageGenerationRoute}>{() => <WithManager />}</SessionGate>
    </PageContainer>
  );
}

function WithManager() {
  const { manager } = useSession();
  const service = useMemo(() => (manager ? createGenerationService(manager) : null), [manager]);
  if (!manager || !service) return <Skeleton className="h-40" />;
  return <ImageGeneration service={service} manager={manager} />;
}

type CapabilityState = { status: "loading" } | { status: "error"; message: string; sessionEnded: boolean } | { status: "ready"; capabilities: GenerationCapabilities };

function ImageGeneration({ service }: { service: GenerationService; manager: SessionManager }) {
  const [capabilities, setCapabilities] = useState<CapabilityState>({ status: "loading" });
  const [attempt, setAttempt] = useState(0);
  const [created, setCreated] = useState<Generation | null>(null);

  useEffect(() => {
    const controller = new AbortController();
    service.capabilities(controller.signal).then(
      (result) => setCapabilities({ status: "ready", capabilities: result }),
      (error: unknown) => {
        if (controller.signal.aborted) return;
        const described = describeGenerationError(error, "engines");
        setCapabilities({ status: "error", message: described.message, sessionEnded: described.sessionEnded });
      },
    );
    return () => controller.abort();
  }, [service, attempt]);

  const recheck = () => {
    setCapabilities({ status: "loading" });
    setAttempt((value) => value + 1);
  };

  if (capabilities.status === "loading") {
    return (
      <div role="status" aria-live="polite" className="flex flex-col gap-3">
        <span className="sr-only">Checking what this server can generate…</span>
        <Skeleton className="h-24" />
        <Skeleton className="h-40" />
      </div>
    );
  }
  if (capabilities.status === "error") {
    return (
      <div className="flex flex-col items-start gap-3">
        <Alert tone="danger" title="We could not check what this server can generate">
          {capabilities.message}
        </Alert>
        <div className="flex flex-wrap gap-2">
          <Button variant="secondary" onClick={recheck}>
            Try again
          </Button>
          {capabilities.sessionEnded && (
            <ButtonLink href={signInWithReturn(imageGenerationRoute)} variant="secondary">
              Sign in again
            </ButtonLink>
          )}
        </div>
      </div>
    );
  }

  const { available_kinds: kinds, engines } = capabilities.capabilities;
  const available = kinds.includes("image");
  const engine = engines.find((item) => item.kinds.includes("image"));

  return (
    <div className="grid gap-6 lg:grid-cols-[minmax(0,1fr)_minmax(0,1fr)]">
      {available ? (
        <GenerationForm
          service={service}
          kinds={kinds}
          engineName={engine?.name ?? null}
          onCreated={setCreated}
          onEngineUnavailable={recheck}
        />
      ) : (
        <section aria-labelledby="unavailable-title" className="flex flex-col items-start gap-3 self-start" data-testid="generation-unavailable">
          <h2 id="unavailable-title" className="sr-only">
            Availability
          </h2>
          <Alert tone="info" title="Image generation is not available on this server">
            No image generation engine is configured on this server, so nothing can be generated here. No result or progress is simulated. An administrator can
            configure an engine; your earlier generations, if any, stay listed.
          </Alert>
          <Button variant="secondary" onClick={recheck}>
            <Icon name="refresh" size={18} />
            Check again
          </Button>
        </section>
      )}
      <GenerationHistory service={service} created={created} canCancel />
    </div>
  );
}

function GenerationForm({
  service,
  kinds,
  engineName,
  onCreated,
  onEngineUnavailable,
}: {
  service: GenerationService;
  kinds: GenerationCapabilities["available_kinds"];
  engineName: string | null;
  onCreated: (generation: Generation) => void;
  onEngineUnavailable: () => void;
}) {
  const [form, setForm] = useState<ImageForm>(emptyImageForm);
  const [errors, setErrors] = useState<Partial<Record<ImageFormField, string>>>({});
  const [formError, setFormError] = useState<string | null>(null);
  const [success, setSuccess] = useState<string | null>(null);
  const [pending, setPending] = useState(false);
  const promptRef = useRef<HTMLTextAreaElement>(null);
  const titleId = useId();
  const set = <K extends keyof ImageForm>(key: K, value: ImageForm[K]) => setForm((current) => ({ ...current, [key]: value }));
  const length = promptLength(form.prompt);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (pending) return;
    setFormError(null);
    setSuccess(null);
    const built = buildImageRequest(form, kinds);
    if (!built.ok) {
      setErrors(built.errors);
      if (built.errors.prompt) promptRef.current?.focus();
      else if (built.errors.kind) setFormError(built.errors.kind);
      return;
    }
    setErrors({});
    setPending(true);
    try {
      const generation = await service.createImage(built.request);
      onCreated(generation);
      setSuccess(`Request sent to ${generation.engine}. Its status is shown in your generations.`);
    } catch (error) {
      const described = describeGenerationError(error, "create");
      setErrors(described.fieldErrors);
      setFormError(described.message);
      if (described.engineUnavailable) onEngineUnavailable();
    } finally {
      setPending(false);
    }
  }

  const sizeModes: { value: SizeMode; label: string }[] = [
    { value: "default", label: "Engine default" },
    { value: "aspect_ratio", label: "Aspect ratio" },
    { value: "custom", label: "Width × height" },
  ];

  return (
    <section aria-labelledby={titleId} className="flex flex-col gap-4 self-start rounded-lg border border-line bg-surface p-4 sm:p-5">
      <div>
        <h2 id={titleId} className="text-base font-semibold text-fg">
          New image
        </h2>
        {engineName && <p className="mt-1 text-sm text-fg-muted">Engine on this server: {engineName}</p>}
      </div>
      <form noValidate onSubmit={submit} className="flex flex-col gap-4" aria-label="Image generation request">
        <FormField
          id="generation-prompt"
          label="Prompt"
          required
          error={errors.prompt}
          hint={`${length} / ${PROMPT_MAX_LENGTH} characters`}
        >
          {(field) => (
            <textarea
              {...field}
              ref={promptRef}
              rows={4}
              value={form.prompt}
              onChange={(event) => set("prompt", event.target.value)}
              className={cn(inputClasses.replace("h-11 ", ""), "min-h-28 py-2 leading-relaxed")}
            />
          )}
        </FormField>

        <fieldset className="flex flex-col gap-2">
          <legend className="mb-1 text-sm font-medium text-fg">Size</legend>
          <div className="grid grid-cols-1 gap-1 sm:grid-cols-3">
            {sizeModes.map((mode) => (
              <label key={mode.value} className="flex min-h-11 cursor-pointer items-center gap-2 rounded-md px-2 text-sm text-fg hover:bg-surface-hover">
                <input
                  type="radio"
                  name="size-mode"
                  value={mode.value}
                  checked={form.sizeMode === mode.value}
                  onChange={() => set("sizeMode", mode.value)}
                  className="h-5 w-5 accent-[var(--accent)]"
                />
                {mode.label}
              </label>
            ))}
          </div>
          {form.sizeMode === "aspect_ratio" && (
            <FormField id="generation-aspect" label="Aspect ratio" required error={errors.aspect_ratio}>
              {(field) => (
                <select {...field} value={form.aspectRatio} onChange={(event) => set("aspectRatio", event.target.value as AspectRatio)} className={inputClasses}>
                  {ASPECT_RATIOS.map((ratio) => (
                    <option key={ratio} value={ratio}>
                      {ratio}
                    </option>
                  ))}
                </select>
              )}
            </FormField>
          )}
          {form.sizeMode === "custom" && (
            <div className="grid grid-cols-2 gap-3">
              <FormField id="generation-width" label="Width (px)" required error={errors.width} hint={`${IMAGE_SIZE_RANGE.min}–${IMAGE_SIZE_RANGE.max}, multiple of 8`}>
                {(field) => <Input {...field} inputMode="numeric" value={form.width} onChange={(event) => set("width", event.target.value)} />}
              </FormField>
              <FormField id="generation-height" label="Height (px)" required error={errors.height} hint={`${IMAGE_SIZE_RANGE.min}–${IMAGE_SIZE_RANGE.max}, multiple of 8`}>
                {(field) => <Input {...field} inputMode="numeric" value={form.height} onChange={(event) => set("height", event.target.value)} />}
              </FormField>
            </div>
          )}
        </fieldset>

        <details className="rounded-md border border-line px-3 py-1 [&[open]]:pb-3">
          <summary className="flex min-h-11 cursor-pointer items-center text-sm font-medium text-fg">More options</summary>
          <div className="flex flex-col gap-3 pt-2">
            <FormField id="generation-negative" label="Negative prompt" error={errors.negative_prompt} hint={`What the image should avoid (at most ${NEGATIVE_PROMPT_MAX_LENGTH} characters).`}>
              {(field) => <Input {...field} value={form.negativePrompt} onChange={(event) => set("negativePrompt", event.target.value)} />}
            </FormField>
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
              <FormField id="generation-steps" label="Steps" error={errors.steps} hint={`${STEPS_RANGE.min}–${STEPS_RANGE.max}`}>
                {(field) => <Input {...field} inputMode="numeric" value={form.steps} onChange={(event) => set("steps", event.target.value)} />}
              </FormField>
              <FormField id="generation-seed" label="Seed" error={errors.seed} hint={`${SEED_RANGE.min}–${SEED_RANGE.max}`}>
                {(field) => <Input {...field} inputMode="numeric" value={form.seed} onChange={(event) => set("seed", event.target.value)} />}
              </FormField>
              <FormField id="generation-guidance" label="Guidance" error={errors.guidance_scale} hint={`${GUIDANCE_RANGE.min}–${GUIDANCE_RANGE.max}`}>
                {(field) => <Input {...field} inputMode="decimal" value={form.guidance} onChange={(event) => set("guidance", event.target.value)} />}
              </FormField>
            </div>
          </div>
        </details>

        <div aria-live="polite" className="flex flex-col gap-2">
          {formError && (
            <Alert tone="danger" title="The image was not requested">
              {formError}
            </Alert>
          )}
          {success && (
            <Alert tone="success" title="Requested">
              {success}
            </Alert>
          )}
        </div>
        <Button type="submit" className="self-start" aria-disabled={pending || undefined}>
          <Icon name="sparkles" size={18} />
          {pending ? "Sending…" : "Generate"}
        </Button>
      </form>
    </section>
  );
}

const statusLabels: Record<GenerationStatus, { label: string; tone: PillTone }> = {
  queued: { label: "Queued", tone: "neutral" },
  running: { label: "Running", tone: "info" },
  succeeded: { label: "Succeeded", tone: "success" },
  failed: { label: "Failed", tone: "danger" },
  cancelled: { label: "Cancelled", tone: "warning" },
};

type HistoryState =
  | { status: "loading" }
  | { status: "error"; message: string }
  | { status: "ready"; items: Generation[]; cursor: string | null; loadingMore: boolean; moreError?: string };

function GenerationHistory({ service, created, canCancel }: { service: GenerationService; created: Generation | null; canCancel: boolean }) {
  const [state, setState] = useState<HistoryState>({ status: "loading" });
  const [attempt, setAttempt] = useState(0);
  const [itemErrors, setItemErrors] = useState<Record<string, string>>({});
  const [cancelling, setCancelling] = useState<string | null>(null);

  useEffect(() => {
    const controller = new AbortController();
    service.list({ kind: "image", signal: controller.signal }).then(
      (page) => setState({ status: "ready", items: page.items, cursor: page.next_cursor, loadingMore: false }),
      (error: unknown) => {
        if (!controller.signal.aborted) setState({ status: "error", message: describeGenerationError(error, "list").message });
      },
    );
    return () => controller.abort();
  }, [service, attempt]);

  const upsert = useCallback((generation: Generation) => {
    setState((current) => {
      if (current.status !== "ready") return current;
      const exists = current.items.some((item) => item.id === generation.id);
      return {
        ...current,
        items: exists ? current.items.map((item) => (item.id === generation.id ? generation : item)) : [generation, ...current.items],
      };
    });
  }, []);

  // A new request appears at the top of the list.
  const [shownCreated, setShownCreated] = useState<Generation | null>(null);
  if (created && created !== shownCreated && state.status === "ready") {
    setShownCreated(created);
    upsert(created);
  }

  // Active generations are re-read from the API (real status and progress).
  const activeIds = state.status === "ready" ? state.items.filter(isActiveGeneration).map((item) => item.id).join(",") : "";
  useEffect(() => {
    if (!activeIds) return;
    const controller = new AbortController();
    const timer = setInterval(() => {
      for (const id of activeIds.split(",")) {
        service.get(id, controller.signal).then(upsert, () => undefined);
      }
    }, POLL_INTERVAL_MS);
    return () => {
      clearInterval(timer);
      controller.abort();
    };
  }, [activeIds, service, upsert]);

  async function cancel(generation: Generation) {
    if (cancelling) return;
    setCancelling(generation.id);
    setItemErrors((current) => {
      const next = { ...current };
      delete next[generation.id];
      return next;
    });
    try {
      upsert(await service.cancel(generation.id));
    } catch (error) {
      const described = describeGenerationError(error, "cancel");
      setItemErrors((current) => ({ ...current, [generation.id]: described.message }));
      if (described.code === "generation_not_cancellable") service.get(generation.id).then(upsert, () => undefined);
    } finally {
      setCancelling(null);
    }
  }

  async function loadMore() {
    if (state.status !== "ready" || !state.cursor || state.loadingMore) return;
    setState({ ...state, loadingMore: true, moreError: undefined });
    try {
      const page = await service.list({ kind: "image", cursor: state.cursor });
      setState((current) =>
        current.status !== "ready"
          ? current
          : {
              status: "ready",
              items: [...current.items, ...page.items.filter((item) => !current.items.some((known) => known.id === item.id))],
              cursor: page.next_cursor,
              loadingMore: false,
            },
      );
    } catch (error) {
      setState((current) => (current.status === "ready" ? { ...current, loadingMore: false, moreError: describeGenerationError(error, "list").message } : current));
    }
  }

  return (
    <section aria-labelledby="generations-title" className="flex flex-col gap-3">
      <div className="flex items-center justify-between gap-2">
        <h2 id="generations-title" className="text-sm font-semibold text-fg">
          Your image generations
        </h2>
        <Button
          variant="ghost"
          onClick={() => {
            setState({ status: "loading" });
            setAttempt((value) => value + 1);
          }}
        >
          <Icon name="refresh" size={18} />
          Refresh
        </Button>
      </div>
      {state.status === "loading" ? (
        <div role="status" aria-live="polite" className="flex flex-col gap-2">
          <span className="sr-only">Loading your generations…</span>
          <Skeleton className="h-20" />
          <Skeleton className="h-20" />
        </div>
      ) : state.status === "error" ? (
        <div className="flex flex-col items-start gap-2">
          <Alert tone="danger" title="Your generations could not be loaded">
            {state.message}
          </Alert>
          <Button variant="secondary" onClick={() => setAttempt((value) => value + 1)}>
            Try again
          </Button>
        </div>
      ) : state.items.length === 0 ? (
        <p className="rounded-lg border border-dashed border-line-strong p-6 text-sm text-fg-muted">No image generations yet.</p>
      ) : (
        <ul aria-label="Image generations" className="flex flex-col gap-2">
          {state.items.map((generation) => {
            const status = statusLabels[generation.status];
            const active = isActiveGeneration(generation);
            return (
              <li key={generation.id} data-testid="generation-item" className="flex flex-col gap-2 rounded-lg border border-line bg-surface p-3">
                <div className="flex flex-wrap items-center gap-2">
                  <Pill tone={status.tone}>{status.label}</Pill>
                  <span className="text-xs text-fg-muted">
                    {formatDateTime(generation.created_at)} · {generation.engine}
                  </span>
                </div>
                <p className="text-sm break-words text-fg">{generation.prompt}</p>
                {generation.status === "running" && generation.progress > 0 && (
                  <div className="flex items-center gap-2 text-xs text-fg-muted">
                    <progress max={100} value={generation.progress} className="h-2 flex-1 accent-[var(--accent)]" aria-label="Progress reported by the engine" />
                    <span className="tabular-nums">{generation.progress}% (reported by the engine)</span>
                  </div>
                )}
                {generation.status === "failed" && generation.error && (
                  <p className="text-sm text-danger">{generation.error.message || generation.error.code}</p>
                )}
                {generation.status === "succeeded" && generation.result_media_id && (
                  <Link href="/media-library" className="inline-flex min-h-11 items-center gap-2 self-start text-sm text-accent underline-offset-4 hover:underline">
                    <Icon name="library" size={16} />
                    Saved to your media library
                  </Link>
                )}
                {itemErrors[generation.id] && (
                  <Alert tone="danger" title="Not cancelled">
                    {itemErrors[generation.id]}
                  </Alert>
                )}
                {active && canCancel && (
                  <Button
                    variant="dangerOutline"
                    className="self-start"
                    aria-disabled={cancelling === generation.id || undefined}
                    aria-label={`Cancel the generation “${generation.prompt.slice(0, 60)}”`}
                    onClick={() => void cancel(generation)}
                  >
                    {cancelling === generation.id ? "Cancelling…" : "Cancel"}
                  </Button>
                )}
              </li>
            );
          })}
        </ul>
      )}
      {state.status === "ready" && state.moreError && (
        <Alert tone="danger" title="More generations could not be loaded">
          {state.moreError}
        </Alert>
      )}
      {state.status === "ready" && state.cursor && (
        <Button variant="secondary" className="self-start" aria-disabled={state.loadingMore || undefined} onClick={() => void loadMore()}>
          {state.loadingMore ? "Loading…" : "Load more"}
        </Button>
      )}
    </section>
  );
}
