"use client";

import { DeviceAiSettings, deviceRuntime } from "@/components/pwa/device-ai-settings";
import { Alert } from "@/components/ui/alert";
import { Pill, type PillTone } from "@/components/ui/pill";
import { describeCost, type GenerationProvider, type GenerationProviders, type ProviderCapability, type ProviderStatus } from "@/services/generation/studio-api";

const statusView: Record<ProviderStatus, { label: string; tone: PillTone }> = {
  available: { label: "Disponible", tone: "success" },
  unreachable: { label: "Ne répond pas", tone: "warning" },
  misconfigured: { label: "Mal configuré", tone: "danger" },
  not_configured: { label: "Non configuré", tone: "neutral" },
};

export const capabilityLabels: Record<ProviderCapability, string> = {
  text_to_image: "Texte vers image",
  image_to_image: "Image vers image",
  style_reference: "Références de style",
  video: "Vidéo",
  text: "Texte (assistant)",
};

/** Setup steps shown when the providers list cannot be read (same as the backend's notes). */
const FALLBACK_STEPS = [
  { title: "ComfyUI (local)", lines: ["GENERATION_COMFYUI_URL=http://127.0.0.1:8188", "GENERATION_COMFYUI_CHECKPOINT=<un fichier checkpoint de ce serveur>"] },
  { title: "AUTOMATIC1111 / SD WebUI (local, lancé avec --api)", lines: ["GENERATION_A1111_URL=http://127.0.0.1:7860"] },
];

/** Every provider the server knows, with its real state (from GET /generations/providers). */
export function ProvidersPanel({ data }: { data: GenerationProviders }) {
  const media = data.providers.filter((item) => !(item.capabilities.length === 1 && item.capabilities[0] === "text"));
  return (
    <details className="rounded-lg border border-line bg-surface px-4 py-1 [&[open]]:pb-4" data-testid="providers-panel">
      <summary className="flex min-h-11 cursor-pointer items-center justify-between gap-2 text-sm font-medium text-fg">
        <span>Modèles de ce serveur</span>
        <span className="text-xs font-normal text-fg-muted">
          {media.filter((item) => item.status === "available").length} disponible(s) · ordre : {data.selection === "quality" ? "qualité" : "coût"}
          {data.quota.limit !== null ? ` · quota : ${data.quota.remaining}/${data.quota.limit} restant(s) aujourd'hui` : ""}
        </span>
      </summary>
      <ul className="mt-2 flex flex-col gap-2" aria-label="Services de génération">
        {media.map((provider) => (
          <ProviderRow key={provider.name} provider={provider} />
        ))}
      </ul>
    </details>
  );
}

function ProviderRow({ provider }: { provider: GenerationProvider }) {
  const status = statusView[provider.status];
  return (
    <li className="flex flex-col gap-1 rounded-md border border-line p-3" data-testid="provider-row">
      <div className="flex flex-wrap items-center gap-2">
        <span className="text-sm font-medium text-fg">{provider.label}</span>
        <Pill tone={status.tone}>{status.label}</Pill>
        <Pill tone="neutral">{provider.location === "local" ? "Local" : "Distant"}</Pill>
      </div>
      <p className="text-xs text-fg-muted">
        {provider.capabilities.map((item) => capabilityLabels[item]).join(" · ")}
        {provider.status !== "not_configured" ? ` · ${describeCost(provider)}` : ""}
      </p>
      {provider.status !== "available" && provider.status !== "not_configured" && <p className="text-xs text-warning">{provider.message}</p>}
    </li>
  );
}

/** Honest screen when no image model is configured: how to configure one locally. */
export function NotConfigured({ data, onDeviceChange }: { data: GenerationProviders | null; onDeviceChange?: () => void }) {
  if (deviceRuntime) {
    return (
      <div className="flex flex-col gap-3">
        <Alert tone="info" title="La génération d'images n'est pas encore configurée dans cette app">
          Rien ne peut être généré tant qu&apos;un service d&apos;IA n&apos;est pas choisi ci-dessous. Aucun résultat ni progression n&apos;est simulé.
        </Alert>
        <DeviceAiSettings onChange={onDeviceChange} />
      </div>
    );
  }
  const steps = data
    ? data.providers
        .filter((item) => item.capabilities.some((capability) => capability === "text_to_image" || capability === "image_to_image"))
        .map((item) => ({ title: item.label, status: item.status, message: item.message, lines: item.setup.map((name) => `${name}=…`), note: item.note }))
    : FALLBACK_STEPS.map((item) => ({ ...item, status: "not_configured" as ProviderStatus, message: "", note: "" }));
  return (
    <div className="flex flex-col gap-3">
      <Alert tone="info" title="La génération d'images n'est pas disponible sur ce serveur">
        Aucun moteur de génération d&apos;images n&apos;est configuré sur ce serveur : rien ne peut être généré ici. Aucun résultat ni progression n&apos;est simulé. Un administrateur peut
        configurer un moteur ; tes générations précédentes, s&apos;il y en a, restent listées.
      </Alert>
      <section aria-labelledby="setup-title" className="rounded-lg border border-line bg-surface p-4" data-testid="generation-setup">
        <h3 id="setup-title" className="text-sm font-semibold text-fg">
          Configurer un modèle sur ta propre machine
        </h3>
        <p className="mt-1 text-sm text-fg-muted">
          Lance un de ces serveurs locaux gratuits, mets ses variables dans l&apos;environnement du serveur (ou backend/.env), puis vérifie à nouveau. Les clés et adresses restent sur le serveur, jamais dans le navigateur. Les API distantes compatibles OpenAI sont coupées par défaut car elles peuvent être payantes.
        </p>
        <ol className="mt-3 flex list-decimal flex-col gap-3 pl-5">
          {steps.map((step) => (
            <li key={step.title} className="text-sm text-fg">
              <span className="font-medium">{step.title}</span>
              {step.status !== "not_configured" && <span className="ml-2 text-xs text-warning">({statusView[step.status].label}: {step.message})</span>}
              {step.note && <p className="text-xs text-fg-muted">{step.note}</p>}
              <pre className="mt-1 overflow-x-auto rounded-md bg-surface-hover p-2 text-xs text-fg">{step.lines.join("\n")}</pre>
            </li>
          ))}
        </ol>
      </section>
    </div>
  );
}
