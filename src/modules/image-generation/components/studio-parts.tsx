"use client";

import { useEffect, useState } from "react";
import { Alert } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Icon } from "@/components/ui/icon";
import { Input } from "@/components/ui/input";
import { Skeleton } from "@/components/ui/skeleton";
import { cn } from "@/lib/cn";
import type { MediaApi } from "@/services/media/media-api";
import { describePresetError, type GenerationPreset, type StudioService } from "@/services/generation/studio-api";
import type { Generation } from "@/types/generation";
import type { Media } from "@/types/media";

/** Signed thumbnail of a media of the user (real file from the media API); nothing when it fails. */
export function Thumbnail({ media, id, alt, className }: { media: MediaApi; id: string; alt: string; className?: string }) {
  const [url, setUrl] = useState<string | null>(null);
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    const controller = new AbortController();
    media.thumbnailLink(id, controller.signal).then(
      (link) => setUrl(link.url),
      () => !controller.signal.aborted && setFailed(true),
    );
    return () => controller.abort();
  }, [media, id]);
  if (failed) return <div className={cn("flex items-center justify-center bg-surface-sunken text-xs text-fg-muted", className)}>Pas d&apos;aperçu</div>;
  if (!url) return <Skeleton className={className} />;
  // Signed URL of the API (another origin): next/image is not configured for it.
  // eslint-disable-next-line @next/next/no-img-element
  return <img src={url} alt={alt} className={cn("object-cover", className)} />;
}

type PickerState = { status: "loading" } | { status: "error" } | { status: "ready"; items: Media[] };

/** Ready images of the user's library to use as a reference or style image. */
export function ReferencePicker({
  media,
  label,
  selected,
  max,
  onChange,
  testId,
}: {
  media: MediaApi;
  label: string;
  selected: readonly string[];
  max: number;
  onChange: (ids: string[]) => void;
  testId: string;
}) {
  const [state, setState] = useState<PickerState>({ status: "loading" });
  useEffect(() => {
    const controller = new AbortController();
    media.list({ kind: "image", status: "ready", limit: 24 }, controller.signal).then(
      (page) => setState({ status: "ready", items: page.items.filter((item) => item.status === "ready" && item.content_type.startsWith("image/")) }),
      () => !controller.signal.aborted && setState({ status: "error" }),
    );
    return () => controller.abort();
  }, [media]);

  const toggle = (id: string) => {
    if (selected.includes(id)) onChange(selected.filter((item) => item !== id));
    else if (selected.length < max) onChange([...selected, id]);
  };

  return (
    <fieldset className="flex flex-col gap-2" data-testid={testId}>
      <legend className="mb-1 text-sm font-medium text-fg">
        {label} <span className="font-normal text-fg-muted">(jusqu&apos;à {max}, depuis ta bibliothèque)</span>
      </legend>
      {state.status === "loading" && <Skeleton className="h-20" />}
      {state.status === "error" && <p className="text-sm text-fg-muted">Tes images n&apos;ont pas pu être chargées.</p>}
      {state.status === "ready" && state.items.length === 0 && <p className="text-sm text-fg-muted">Aucune image prête dans ta bibliothèque pour l&apos;instant.</p>}
      {state.status === "ready" && state.items.length > 0 && (
        <ul className="grid grid-cols-4 gap-2 sm:grid-cols-6">
          {state.items.map((item) => {
            const checked = selected.includes(item.id);
            return (
              <li key={item.id}>
                <label className={cn("relative block min-h-11 cursor-pointer overflow-hidden rounded-md border-2", checked ? "border-accent" : "border-transparent")}>
                  <input type="checkbox" className="sr-only" checked={checked} onChange={() => toggle(item.id)} aria-label={`${label} : ${item.filename}`} />
                  <Thumbnail media={media} id={item.id} alt="" className="aspect-square w-full" />
                  {checked && (
                    <span className="absolute top-1 right-1 rounded-full bg-accent p-0.5 text-accent-contrast">
                      <Icon name="check" size={14} />
                    </span>
                  )}
                </label>
              </li>
            );
          })}
        </ul>
      )}
    </fieldset>
  );
}

/** Saved presets: apply one to the form, save the current prompt, delete. */
export function PresetsBar({
  studio,
  current,
  onApply,
}: {
  studio: StudioService;
  current: () => { prompt: string; parameters: Record<string, unknown> } | null;
  onApply: (preset: GenerationPreset) => void;
}) {
  const [presets, setPresets] = useState<GenerationPreset[] | null>(null);
  const [name, setName] = useState("");
  const [message, setMessage] = useState<{ tone: "danger" | "success"; text: string } | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    const controller = new AbortController();
    studio.presets(controller.signal).then(setPresets, () => !controller.signal.aborted && setPresets([]));
    return () => controller.abort();
  }, [studio]);

  async function save() {
    if (busy) return;
    const values = current();
    if (!values) {
      setMessage({ tone: "danger", text: "Écris d'abord une description valide : le préréglage enregistre la description et les réglages actuels." });
      return;
    }
    if (!name.trim()) {
      setMessage({ tone: "danger", text: "Donne un nom au préréglage." });
      return;
    }
    setBusy(true);
    try {
      const preset = await studio.savePreset({ name: name.trim(), kind: "image", prompt: values.prompt, parameters: values.parameters });
      setPresets((list) => [...(list ?? []), preset].sort((a, b) => a.name.localeCompare(b.name)));
      setName("");
      setMessage({ tone: "success", text: `Préréglage « ${preset.name} » enregistré.` });
    } catch (error) {
      setMessage({ tone: "danger", text: describePresetError(error) });
    } finally {
      setBusy(false);
    }
  }

  async function remove(preset: GenerationPreset) {
    try {
      await studio.deletePreset(preset.id);
      setPresets((list) => (list ?? []).filter((item) => item.id !== preset.id));
    } catch (error) {
      setMessage({ tone: "danger", text: describePresetError(error) });
    }
  }

  return (
    <details className="rounded-md border border-line px-3 py-1 [&[open]]:pb-3" data-testid="presets">
      <summary className="flex min-h-11 cursor-pointer items-center gap-2 text-sm font-medium text-fg">
        <Icon name="bookmark" size={16} />
        Préréglages {presets ? `(${presets.length})` : ""}
      </summary>
      <div className="flex flex-col gap-3 pt-2">
        {presets && presets.length > 0 && (
          <ul aria-label="Préréglages enregistrés" className="flex flex-col gap-1">
            {presets.map((preset) => (
              <li key={preset.id} className="flex items-center gap-2">
                <Button variant="secondary" className="flex-1 justify-start truncate" onClick={() => onApply(preset)} aria-label={`Utiliser le préréglage ${preset.name}`}>
                  {preset.name}
                </Button>
                <Button variant="ghost" onClick={() => void remove(preset)} aria-label={`Supprimer le préréglage ${preset.name}`}>
                  <Icon name="trash" size={16} />
                </Button>
              </li>
            ))}
          </ul>
        )}
        {presets && presets.length === 0 && <p className="text-sm text-fg-muted">Aucun préréglage pour l&apos;instant.</p>}
        <div className="flex gap-2">
          <Input aria-label="Nom du préréglage" placeholder="Nom du préréglage" value={name} maxLength={80} onChange={(event) => setName(event.target.value)} />
          <Button variant="secondary" onClick={() => void save()} aria-disabled={busy || undefined}>
            Enregistrer le préréglage
          </Button>
        </div>
        {message && (
          <Alert tone={message.tone} title={message.tone === "success" ? "Enregistré" : "Non enregistré"}>
            {message.text}
          </Alert>
        )}
      </div>
    </details>
  );
}

/** Succeeded generations as a grid of their real results. */
export function Gallery({ items, media, onReuse }: { items: Generation[]; media: MediaApi; onReuse: (generation: Generation) => void }) {
  const done = items.filter((item) => item.status === "succeeded" && item.result_media_id);
  if (done.length === 0) return null;
  return (
    <section aria-labelledby="gallery-title" className="flex flex-col gap-2">
      <h2 id="gallery-title" className="text-sm font-semibold text-fg">
        Tes créations
      </h2>
      <ul className="grid grid-cols-2 gap-2 sm:grid-cols-3" aria-label="Créations">
        {done.map((item) => (
          <li key={item.id} className="flex flex-col gap-1" data-testid="gallery-item">
            <Thumbnail media={media} id={item.result_media_id as string} alt={item.prompt} className="aspect-square w-full rounded-md" />
            <Button variant="ghost" className="justify-start" onClick={() => onReuse(item)} aria-label={`Réutiliser la description « ${item.prompt.slice(0, 60)} »`}>
              <Icon name="retry" size={16} />
              Réutiliser
            </Button>
          </li>
        ))}
      </ul>
    </section>
  );
}
