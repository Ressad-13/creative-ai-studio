"use client";

import { DeviceAiSettings, deviceRuntime } from "@/components/pwa/device-ai-settings";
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
import { createStudioService, hasCapability, usableImageProviders, type GenerationPreset, type GenerationProviders, type StudioService } from "@/services/generation/studio-api";
import type { MediaApi } from "@/services/media/media-api";
import { mediaApiFor } from "@/services/media/session-media-api";
import { NotConfigured, ProvidersPanel } from "./providers-panel";
import { Gallery, PresetsBar, ReferencePicker } from "./studio-parts";
import { isActiveGeneration } from "@/services/generation/parsers";
import {
  applyStudioOptions,
  ASPECT_RATIOS,
  buildImageRequest,
  formFromPreset,
  MAX_BATCH,
  MAX_INPUT_IMAGES,
  MAX_STYLE_REFERENCES,
  STRENGTH_RANGE,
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
        eyebrow="Générer"
        title="Génération d'images"
        description="Image à partir d'un texte ou d'une image, avec les modèles configurés sur ce serveur. Les résultats sont de vraies créations de ces modèles, enregistrées dans ta bibliothèque ; rien n'est simulé."
      />
      <SessionGate returnPath={imageGenerationRoute}>{() => <WithManager />}</SessionGate>
    </PageContainer>
  );
}

function WithManager() {
  const { manager } = useSession();
  const service = useMemo(() => (manager ? createGenerationService(manager) : null), [manager]);
  const studio = useMemo(() => (manager ? createStudioService(manager) : null), [manager]);
  const media = useMemo(() => (manager ? mediaApiFor(manager) : null), [manager]);
  if (!manager || !service || !studio || !media) return <Skeleton className="h-40" />;
  return <ImageGeneration service={service} studio={studio} media={media} manager={manager} />;
}

type CapabilityState = { status: "loading" } | { status: "error"; message: string; sessionEnded: boolean } | { status: "ready"; capabilities: GenerationCapabilities };

function ImageGeneration({ service, studio, media }: { service: GenerationService; studio: StudioService; media: MediaApi; manager: SessionManager }) {
  const [capabilities, setCapabilities] = useState<CapabilityState>({ status: "loading" });
  const [providers, setProviders] = useState<GenerationProviders | null>(null);
  const [attempt, setAttempt] = useState(0);
  const [created, setCreated] = useState<Generation[]>([]);
  const [seed, setSeed] = useState<{ key: number; form: ImageForm } | null>(null);

  useEffect(() => {
    const controller = new AbortController();
    // Older servers have no providers list: the page then works with /engines only.
    studio.providers(controller.signal).then(setProviders, () => undefined);
    return () => controller.abort();
  }, [studio, attempt]);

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
        <span className="sr-only">Vérification de ce que ce serveur peut générer…</span>
        <Skeleton className="h-24" />
        <Skeleton className="h-40" />
      </div>
    );
  }
  if (capabilities.status === "error") {
    return (
      <div className="flex flex-col items-start gap-3">
        <Alert tone="danger" title="Impossible de vérifier ce que ce serveur peut générer">
          {capabilities.message}
        </Alert>
        <div className="flex flex-wrap gap-2">
          <Button variant="secondary" onClick={recheck}>
            Réessayer
          </Button>
          {capabilities.sessionEnded && (
            <ButtonLink href={signInWithReturn(imageGenerationRoute)} variant="secondary">
              Se reconnecter
            </ButtonLink>
          )}
        </div>
      </div>
    );
  }

  const { available_kinds: kinds, engines } = capabilities.capabilities;
  const available = kinds.includes("image");
  const engine = engines.find((item) => item.kinds.includes("image"));
  const reuse = (prompt: string, parameters: Record<string, unknown>) => setSeed((current) => ({ key: (current?.key ?? 0) + 1, form: formFromPreset(prompt, parameters) }));

  return (
    <div className="grid gap-6 lg:grid-cols-[minmax(0,1fr)_minmax(0,1fr)]">
      {available ? (
        <div className="flex flex-col gap-4 self-start">
          {providers && <ProvidersPanel data={providers} />}
          {deviceRuntime && (
            <details className="rounded-lg border border-line bg-surface p-3 text-sm">
              <summary className="min-h-11 cursor-pointer py-2 font-medium text-fg">Service d&apos;IA sur cet appareil</summary>
              <DeviceAiSettings onChange={recheck} />
            </details>
          )}
          <GenerationForm
            key={seed?.key ?? 0}
            initial={seed?.form}
            service={service}
            studio={studio}
            media={media}
            providers={providers}
            kinds={kinds}
            engineName={engine?.name ?? null}
            onCreated={(items) => setCreated(items)}
            onEngineUnavailable={recheck}
            onPreset={(preset) => reuse(preset.prompt, preset.parameters)}
          />
        </div>
      ) : (
        <section aria-labelledby="unavailable-title" className="flex flex-col items-start gap-3 self-start" data-testid="generation-unavailable">
          <h2 id="unavailable-title" className="sr-only">
            Disponibilité
          </h2>
          <NotConfigured data={providers} onDeviceChange={recheck} />
          <Button variant="secondary" onClick={recheck}>
            <Icon name="refresh" size={18} />
            Vérifier à nouveau
          </Button>
        </section>
      )}
      <GenerationHistory service={service} media={media} created={created} canCancel onReuse={available ? (item) => reuse(item.prompt, item.parameters) : undefined} />
    </div>
  );
}

function GenerationForm({
  initial,
  service,
  studio,
  media,
  providers,
  kinds,
  engineName,
  onCreated,
  onEngineUnavailable,
  onPreset,
}: {
  initial?: ImageForm;
  service: GenerationService;
  studio: StudioService;
  media: MediaApi;
  providers: GenerationProviders | null;
  kinds: GenerationCapabilities["available_kinds"];
  engineName: string | null;
  onCreated: (generations: Generation[]) => void;
  onEngineUnavailable: () => void;
  onPreset: (preset: GenerationPreset) => void;
}) {
  const [form, setForm] = useState<ImageForm>(initial ?? emptyImageForm);
  const [count, setCount] = useState(1);
  const [provider, setProvider] = useState("auto");
  const [referenceIds, setReferenceIds] = useState<string[]>([]);
  const [styleIds, setStyleIds] = useState<string[]>([]);
  const [strength, setStrength] = useState("");
  const usable = providers ? usableImageProviders(providers.providers) : [];
  const canImageToImage = providers ? hasCapability(providers.providers, "image_to_image") : false;
  const canStyle = providers ? hasCapability(providers.providers, "style_reference") : false;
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
    const withOptions = applyStudioOptions(built.request, { referenceIds, styleIds, provider, strength });
    if (!withOptions.ok) {
      setErrors({});
      setFormError(withOptions.error);
      return;
    }
    setErrors({});
    setPending(true);
    try {
      if (count > 1) {
        const batch = await studio.batch({ request: withOptions.request, count });
        onCreated(batch.items);
        setSuccess(`${batch.items.length} variantes demandées. Leur état s'affiche dans tes générations.`);
      } else {
        const generation = await service.createImage(withOptions.request);
        onCreated([generation]);
        setSuccess(`Demande envoyée à ${generation.engine}. Son état s'affiche dans tes générations.`);
      }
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
    { value: "default", label: "Valeur par défaut du moteur" },
    { value: "aspect_ratio", label: "Format" },
    { value: "custom", label: "Largeur × hauteur" },
  ];

  return (
    <section aria-labelledby={titleId} className="flex flex-col gap-4 self-start rounded-lg border border-line bg-surface p-4 sm:p-5">
      <div>
        <h2 id={titleId} className="text-base font-semibold text-fg">
          Nouvelle image
        </h2>
        {engineName && <p className="mt-1 text-sm text-fg-muted">Moteur de ce serveur : {engineName}</p>}
      </div>
      <PresetsBar
        studio={studio}
        onApply={onPreset}
        current={() => {
          const built = buildImageRequest(form, kinds);
          return built.ok ? { prompt: built.request.prompt, parameters: { ...(built.request.parameters ?? {}) } } : null;
        }}
      />
      <form noValidate onSubmit={submit} className="flex flex-col gap-4" aria-label="Demande de génération d'image">
        <FormField
          id="generation-prompt"
          label="Description"
          required
          error={errors.prompt}
          hint={`${length} / ${PROMPT_MAX_LENGTH} caractères`}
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
          <legend className="mb-1 text-sm font-medium text-fg">Taille</legend>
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
            <FormField id="generation-aspect" label="Format" required error={errors.aspect_ratio}>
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
              <FormField id="generation-width" label="Largeur (px)" required error={errors.width} hint={`${IMAGE_SIZE_RANGE.min}–${IMAGE_SIZE_RANGE.max}, multiple de 8`}>
                {(field) => <Input {...field} inputMode="numeric" value={form.width} onChange={(event) => set("width", event.target.value)} />}
              </FormField>
              <FormField id="generation-height" label="Hauteur (px)" required error={errors.height} hint={`${IMAGE_SIZE_RANGE.min}–${IMAGE_SIZE_RANGE.max}, multiple de 8`}>
                {(field) => <Input {...field} inputMode="numeric" value={form.height} onChange={(event) => set("height", event.target.value)} />}
              </FormField>
            </div>
          )}
        </fieldset>

        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
          <FormField id="generation-count" label="Variantes" hint={`1 à ${MAX_BATCH}, chacune avec sa graine`}>
            {(field) => (
              <select {...field} value={count} onChange={(event) => setCount(Number(event.target.value))} className={inputClasses}>
                {Array.from({ length: MAX_BATCH }, (_, index) => index + 1).map((value) => (
                  <option key={value} value={value}>
                    {value}
                  </option>
                ))}
              </select>
            )}
          </FormField>
          {usable.length > 1 && (
            <FormField id="generation-provider" label="Modèle" hint="Les autres restent en secours">
              {(field) => (
                <select {...field} value={provider} onChange={(event) => setProvider(event.target.value)} className={inputClasses}>
                  <option value="auto">Automatique (ordre du serveur)</option>
                  {usable.map((item) => (
                    <option key={item.name} value={item.name}>
                      {item.label}
                    </option>
                  ))}
                </select>
              )}
            </FormField>
          )}
        </div>

        {canImageToImage && (
          <details className="rounded-md border border-line px-3 py-1 [&[open]]:pb-3" data-testid="reference-options">
            <summary className="flex min-h-11 cursor-pointer items-center text-sm font-medium text-fg">Images de référence</summary>
            <div className="flex flex-col gap-3 pt-2">
              <ReferencePicker
                media={media}
                label="Image de référence"
                selected={referenceIds}
                max={1}
                onChange={(ids) => {
                  setReferenceIds(ids);
                  setStyleIds((current) => current.filter((id) => !ids.includes(id)));
                }}
                testId="reference-picker"
              />
              {referenceIds.length > 0 && (
                <FormField id="generation-strength" label="Force" hint={`${STRENGTH_RANGE.min}–${STRENGTH_RANGE.max} : bas = proche de la référence`}>
                  {(field) => <Input {...field} inputMode="decimal" value={strength} onChange={(event) => setStrength(event.target.value)} />}
                </FormField>
              )}
              {canStyle && (
                <ReferencePicker
                  media={media}
                  label="Références de style"
                  selected={styleIds}
                  max={Math.min(MAX_STYLE_REFERENCES, MAX_INPUT_IMAGES - referenceIds.length)}
                  onChange={setStyleIds}
                  testId="style-picker"
                />
              )}
            </div>
          </details>
        )}

        <details className="rounded-md border border-line px-3 py-1 [&[open]]:pb-3">
          <summary className="flex min-h-11 cursor-pointer items-center text-sm font-medium text-fg">Plus d&apos;options</summary>
          <div className="flex flex-col gap-3 pt-2">
            <FormField id="generation-negative" label="À éviter" error={errors.negative_prompt} hint={`Ce que l'image doit éviter (${NEGATIVE_PROMPT_MAX_LENGTH} caractères au maximum).`}>
              {(field) => <Input {...field} value={form.negativePrompt} onChange={(event) => set("negativePrompt", event.target.value)} />}
            </FormField>
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
              <FormField id="generation-steps" label="Étapes" error={errors.steps} hint={`${STEPS_RANGE.min}–${STEPS_RANGE.max}`}>
                {(field) => <Input {...field} inputMode="numeric" value={form.steps} onChange={(event) => set("steps", event.target.value)} />}
              </FormField>
              <FormField id="generation-seed" label="Graine" error={errors.seed} hint={`${SEED_RANGE.min}–${SEED_RANGE.max}`}>
                {(field) => <Input {...field} inputMode="numeric" value={form.seed} onChange={(event) => set("seed", event.target.value)} />}
              </FormField>
              <FormField id="generation-guidance" label="Guidage" error={errors.guidance_scale} hint={`${GUIDANCE_RANGE.min}–${GUIDANCE_RANGE.max}`}>
                {(field) => <Input {...field} inputMode="decimal" value={form.guidance} onChange={(event) => set("guidance", event.target.value)} />}
              </FormField>
            </div>
          </div>
        </details>

        <div aria-live="polite" className="flex flex-col gap-2">
          {formError && (
            <Alert tone="danger" title="L'image n'a pas été demandée">
              {formError}
            </Alert>
          )}
          {success && (
            <Alert tone="success" title="Demandée">
              {success}
            </Alert>
          )}
        </div>
        <Button type="submit" className="self-start" aria-disabled={pending || undefined}>
          <Icon name="sparkles" size={18} />
          {pending ? "Envoi…" : count > 1 ? `Générer ${count}` : "Générer"}
        </Button>
      </form>
    </section>
  );
}

const statusLabels: Record<GenerationStatus, { label: string; tone: PillTone }> = {
  queued: { label: "En file d'attente", tone: "neutral" },
  running: { label: "En cours", tone: "info" },
  succeeded: { label: "Réussie", tone: "success" },
  failed: { label: "Échec", tone: "danger" },
  cancelled: { label: "Annulé", tone: "warning" },
};

type HistoryState =
  | { status: "loading" }
  | { status: "error"; message: string }
  | { status: "ready"; items: Generation[]; cursor: string | null; loadingMore: boolean; moreError?: string };

function GenerationHistory({
  service,
  media,
  created,
  canCancel,
  onReuse,
}: {
  service: GenerationService;
  media: MediaApi;
  created: Generation[];
  canCancel: boolean;
  onReuse?: (generation: Generation) => void;
}) {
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
  const [shownCreated, setShownCreated] = useState<Generation[]>([]);
  if (created.length > 0 && created !== shownCreated && state.status === "ready") {
    setShownCreated(created);
    for (const item of [...created].reverse()) upsert(item);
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
      {state.status === "ready" && onReuse && <Gallery items={state.items} media={media} onReuse={onReuse} />}
      <div className="flex items-center justify-between gap-2">
        <h2 id="generations-title" className="text-sm font-semibold text-fg">
          Tes générations d&apos;images
        </h2>
        <Button
          variant="ghost"
          onClick={() => {
            setState({ status: "loading" });
            setAttempt((value) => value + 1);
          }}
        >
          <Icon name="refresh" size={18} />
          Actualiser
        </Button>
      </div>
      {state.status === "loading" ? (
        <div role="status" aria-live="polite" className="flex flex-col gap-2">
          <span className="sr-only">Chargement de tes générations…</span>
          <Skeleton className="h-20" />
          <Skeleton className="h-20" />
        </div>
      ) : state.status === "error" ? (
        <div className="flex flex-col items-start gap-2">
          <Alert tone="danger" title="Tes générations n'ont pas pu être chargées">
            {state.message}
          </Alert>
          <Button variant="secondary" onClick={() => setAttempt((value) => value + 1)}>
            Réessayer
          </Button>
        </div>
      ) : state.items.length === 0 ? (
        <p className="rounded-lg border border-dashed border-line-strong p-6 text-sm text-fg-muted">Aucune génération d&apos;image pour l&apos;instant.</p>
      ) : (
        <ul aria-label="Générations d'images" className="flex flex-col gap-2">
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
                    <progress max={100} value={generation.progress} className="h-2 flex-1 accent-[var(--accent)]" aria-label="Progression indiquée par le moteur" />
                    <span className="tabular-nums">{generation.progress} % (indiqué par le moteur)</span>
                  </div>
                )}
                {generation.status === "failed" && generation.error && (
                  <p className="text-sm text-danger">{generation.error.message || generation.error.code}</p>
                )}
                {generation.status === "succeeded" && generation.result_media_id && (
                  <Link href="/media-library" className="inline-flex min-h-11 items-center gap-2 self-start text-sm text-accent underline-offset-4 hover:underline">
                    <Icon name="library" size={16} />
                    Enregistrée dans ta bibliothèque
                  </Link>
                )}
                {onReuse && !active && (
                  <Button variant="ghost" className="self-start" onClick={() => onReuse(generation)} aria-label={`Réutiliser la description de « ${generation.prompt.slice(0, 60)} »`}>
                    <Icon name="retry" size={16} />
                    Réutiliser la description
                  </Button>
                )}
                {itemErrors[generation.id] && (
                  <Alert tone="danger" title="Non annulée">
                    {itemErrors[generation.id]}
                  </Alert>
                )}
                {active && canCancel && (
                  <Button
                    variant="dangerOutline"
                    className="self-start"
                    aria-disabled={cancelling === generation.id || undefined}
                    aria-label={`Annuler la génération « ${generation.prompt.slice(0, 60)} »`}
                    onClick={() => void cancel(generation)}
                  >
                    {cancelling === generation.id ? "Annulation…" : "Annuler"}
                  </Button>
                )}
              </li>
            );
          })}
        </ul>
      )}
      {state.status === "ready" && state.moreError && (
        <Alert tone="danger" title="La suite des générations n'a pas pu être chargée">
          {state.moreError}
        </Alert>
      )}
      {state.status === "ready" && state.cursor && (
        <Button variant="secondary" className="self-start" aria-disabled={state.loadingMore || undefined} onClick={() => void loadMore()}>
          {state.loadingMore ? "Chargement…" : "Afficher plus"}
        </Button>
      )}
    </section>
  );
}
