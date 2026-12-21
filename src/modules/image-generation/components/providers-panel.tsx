"use client";

import { DeviceAiSettings, deviceRuntime } from "@/components/pwa/device-ai-settings";
import { Alert } from "@/components/ui/alert";
import { Pill, type PillTone } from "@/components/ui/pill";
import { describeCost, type GenerationProvider, type GenerationProviders, type ProviderCapability, type ProviderStatus } from "@/services/generation/studio-api";

const statusView: Record<ProviderStatus, { label: string; tone: PillTone }> = {
  available: { label: "Available", tone: "success" },
  unreachable: { label: "Not answering", tone: "warning" },
  misconfigured: { label: "Misconfigured", tone: "danger" },
  not_configured: { label: "Not configured", tone: "neutral" },
};

export const capabilityLabels: Record<ProviderCapability, string> = {
  text_to_image: "Text to image",
  image_to_image: "Image to image",
  style_reference: "Style references",
  video: "Video",
  text: "Text (assistant)",
};

/** Setup steps shown when the providers list cannot be read (same as the backend's notes). */
const FALLBACK_STEPS = [
  { title: "ComfyUI (local)", lines: ["GENERATION_COMFYUI_URL=http://127.0.0.1:8188", "GENERATION_COMFYUI_CHECKPOINT=<a checkpoint file of that server>"] },
  { title: "AUTOMATIC1111 / SD WebUI (local, started with --api)", lines: ["GENERATION_A1111_URL=http://127.0.0.1:7860"] },
];

/** Every provider the server knows, with its real state (from GET /generations/providers). */
export function ProvidersPanel({ data }: { data: GenerationProviders }) {
  const media = data.providers.filter((item) => !(item.capabilities.length === 1 && item.capabilities[0] === "text"));
  return (
    <details className="rounded-lg border border-line bg-surface px-4 py-1 [&[open]]:pb-4" data-testid="providers-panel">
      <summary className="flex min-h-11 cursor-pointer items-center justify-between gap-2 text-sm font-medium text-fg">
        <span>Models on this server</span>
        <span className="text-xs font-normal text-fg-muted">
          {media.filter((item) => item.status === "available").length} available · order by {data.selection}
          {data.quota.limit !== null ? ` · quota ${data.quota.remaining}/${data.quota.limit} left today` : ""}
        </span>
      </summary>
      <ul className="mt-2 flex flex-col gap-2" aria-label="Generation providers">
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
        <Pill tone="neutral">{provider.location === "local" ? "Local" : "Remote"}</Pill>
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
        <Alert tone="info" title="Image generation is not set up in this app yet">
          Nothing can be generated until an AI service is chosen below. No result or progress is simulated.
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
      <Alert tone="info" title="Image generation is not available on this server">
        No image generation engine is configured on this server, so nothing can be generated here. No result or progress is simulated. An administrator can
        configure an engine; your earlier generations, if any, stay listed.
      </Alert>
      <section aria-labelledby="setup-title" className="rounded-lg border border-line bg-surface p-4" data-testid="generation-setup">
        <h3 id="setup-title" className="text-sm font-semibold text-fg">
          Configure a model on your own machine
        </h3>
        <p className="mt-1 text-sm text-fg-muted">
          Run one of these free local servers, set its variables in the backend environment (or backend/.env), then check again. Keys and URLs stay on the
          server, never in the browser. Remote OpenAI-compatible APIs are off by default because they may cost money.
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
