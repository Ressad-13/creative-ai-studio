"use client";

import { useEffect, useState } from "react";
import { Alert } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { FormField } from "@/components/ui/form-field";
import { Input } from "@/components/ui/input";
import { PasswordInput } from "@/components/ui/password-input";
import { Select } from "@/components/ui/select";
import { appConfig } from "@/config/app";

/** True in the installable app whose backend runs on the device (GitHub Pages build). */
export const deviceRuntime = process.env.NEXT_PUBLIC_LOCAL_RUNTIME === "1";

/**
 * Services with an OpenAI-compatible API and a free tier that needs no card
 * (their limits change: the user reads them on the service's page).
 */
const SERVICES = [
  { id: "gemini", label: "Google Gemini", url: "https://generativelanguage.googleapis.com/v1beta/openai", keys: "https://aistudio.google.com/apikey" },
  { id: "groq", label: "Groq", url: "https://api.groq.com/openai/v1", keys: "https://console.groq.com/keys" },
  { id: "openrouter", label: "OpenRouter (modèles finissant par :free)", url: "https://openrouter.ai/api/v1", keys: "https://openrouter.ai/keys" },
  { id: "other", label: "Autre service compatible OpenAI", url: "", keys: "" },
] as const;

type ServiceId = (typeof SERVICES)[number]["id"];

interface DeviceAi {
  configured: boolean;
  base_url: string;
  chat_model: string;
  image_model: string;
  has_key: boolean;
}

const endpoint = () => `${appConfig.apiBaseUrl}/__device/ai`;

async function call<T>(path: string, init?: RequestInit): Promise<T> {
  const response = await fetch(`${endpoint()}${path}`, { ...init, headers: { "Content-Type": "application/json" } });
  const body = await response.json().catch(() => null);
  if (!response.ok) throw new Error(body?.error?.message ?? `Le moteur de l'appareil a répondu HTTP ${response.status}.`);
  return body as T;
}

function serviceOf(url: string): ServiceId {
  return SERVICES.find((item) => item.url && item.url === url)?.id ?? (url ? "other" : "gemini");
}

/**
 * On-device app only: the user's own key for an AI service, saved in this
 * browser's storage on the phone (never in the code, never on a server). The
 * assistant and image generation then call that service directly.
 */
export function DeviceAiSettings({ onChange }: { onChange?: () => void }) {
  const [saved, setSaved] = useState<DeviceAi | null>(null);
  const [service, setService] = useState<ServiceId>("gemini");
  const [customUrl, setCustomUrl] = useState("");
  const [key, setKey] = useState("");
  const [models, setModels] = useState<string[] | null>(null);
  const [chatModel, setChatModel] = useState("");
  const [imageModel, setImageModel] = useState("");
  const [busy, setBusy] = useState<"models" | "save" | "remove" | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  useEffect(() => {
    if (!deviceRuntime) return;
    let active = true;
    call<DeviceAi>("").then(
      (data) => {
        if (!active) return;
        setSaved(data);
        if (data.configured) {
          const id = serviceOf(data.base_url);
          setService(id);
          if (id === "other") setCustomUrl(data.base_url);
          setChatModel(data.chat_model);
          setImageModel(data.image_model);
        }
      },
      (reason: Error) => active && setError(reason.message),
    );
    return () => {
      active = false;
    };
  }, []);

  if (!deviceRuntime) return null;

  const chosen = SERVICES.find((item) => item.id === service)!;
  const baseUrl = service === "other" ? customUrl.trim() : chosen.url;
  const keepsKey = Boolean(saved?.configured && saved.base_url === baseUrl);

  const loadModels = async () => {
    setBusy("models");
    setError(null);
    setNotice(null);
    try {
      const data = await call<{ models: string[] }>("/models", { method: "POST", body: JSON.stringify({ base_url: baseUrl, api_key: key }) });
      setModels(data.models);
      if (data.models.length === 0) setNotice("Le service ne propose aucun modèle pour cette clé.");
    } catch (reason) {
      setError((reason as Error).message);
    } finally {
      setBusy(null);
    }
  };

  const save = async () => {
    setBusy("save");
    setError(null);
    setNotice(null);
    try {
      const data = await call<DeviceAi>("", {
        method: "PUT",
        body: JSON.stringify({ base_url: baseUrl, api_key: key, chat_model: chatModel, image_model: imageModel }),
      });
      setSaved(data);
      setKey("");
      setNotice("Enregistré sur cet appareil.");
      onChange?.();
    } catch (reason) {
      setError((reason as Error).message);
    } finally {
      setBusy(null);
    }
  };

  const remove = async () => {
    setBusy("remove");
    setError(null);
    setNotice(null);
    try {
      setSaved(await call<DeviceAi>("", { method: "DELETE" }));
      setModels(null);
      setChatModel("");
      setImageModel("");
      setKey("");
      setNotice("La clé a été retirée de cet appareil.");
      onChange?.();
    } catch (reason) {
      setError((reason as Error).message);
    } finally {
      setBusy(null);
    }
  };

  const modelChoices = (current: string) => {
    const list = models ?? [];
    return current && !list.includes(current) ? [current, ...list] : list;
  };

  return (
    <section aria-labelledby="device-ai-title" className="flex w-full flex-col gap-3 rounded-lg border border-line bg-surface p-4" data-testid="device-ai-settings">
      <div>
        <h3 id="device-ai-title" className="text-sm font-semibold text-fg">
          Utiliser l&apos;IA avec ta propre clé gratuite
        </h3>
        <p className="mt-1 text-sm text-fg-muted">
          Crée une clé sur le site du service (les offres gratuites ne demandent pas de carte), colle-la ici et choisis un modèle. La clé est enregistrée uniquement dans cette app, sur ce téléphone. Tes demandes vont directement à ce service, selon ses limites et ses conditions ; rien n&apos;est simulé.
        </p>
      </div>
      {saved?.configured && (
        <p className="text-sm text-fg" data-testid="device-ai-current">
          Utilisé : {saved.base_url}
          {saved.chat_model && ` · assistant: ${saved.chat_model}`}
          {saved.image_model && ` · images: ${saved.image_model}`}
        </p>
      )}
      <FormField id="device-ai-service" label="Service">
        {(control) => (
          <Select {...control} value={service} onChange={(event) => { setService(event.target.value as ServiceId); setModels(null); }}>
            {SERVICES.map((item) => (
              <option key={item.id} value={item.id}>
                {item.label}
              </option>
            ))}
          </Select>
        )}
      </FormField>
      {service === "other" && (
        <FormField id="device-ai-url" label="Adresse de l'API" hint="L'adresse de base compatible OpenAI, par exemple https://…/v1">
          {(control) => <Input {...control} type="url" inputMode="url" autoComplete="off" value={customUrl} onChange={(event) => setCustomUrl(event.target.value)} />}
        </FormField>
      )}
      <FormField
        id="device-ai-key"
        label="Clé API"
        hint={
          <>
            {keepsKey ? "Laisse vide pour garder la clé enregistrée. " : ""}
            {chosen.keys && (
              <a className="inline-flex min-h-11 items-center underline" href={chosen.keys} target="_blank" rel="noreferrer">
                Obtenir une clé {chosen.label}
              </a>
            )}
          </>
        }
      >
        {(control) => <PasswordInput {...control} autoComplete="new-password" value={key} onChange={(event) => setKey(event.target.value)} />}
      </FormField>
      <Button variant="secondary" onClick={loadModels} loading={busy === "models"} disabled={!baseUrl || (!key && !keepsKey) || busy !== null}>
        Voir les modèles de cette clé
      </Button>
      {(models || chatModel || imageModel) && (
        <>
          <FormField id="device-ai-chat" label="Modèle pour l'assistant">
            {(control) => (
              <Select {...control} value={chatModel} onChange={(event) => setChatModel(event.target.value)}>
                <option value="">Aucun</option>
                {modelChoices(chatModel).map((id) => (
                  <option key={id} value={id}>
                    {id}
                  </option>
                ))}
              </Select>
            )}
          </FormField>
          <FormField id="device-ai-image" label="Modèle pour les images" hint="Seulement si le service crée des images avec cette API ; beaucoup d'offres gratuites ne le font pas.">
            {(control) => (
              <Select {...control} value={imageModel} onChange={(event) => setImageModel(event.target.value)}>
                <option value="">Aucun</option>
                {modelChoices(imageModel).map((id) => (
                  <option key={id} value={id}>
                    {id}
                  </option>
                ))}
              </Select>
            )}
          </FormField>
        </>
      )}
      {error && (
        <Alert tone="danger" title="Non enregistré">
          {error}
        </Alert>
      )}
      {notice && (
        <p role="status" className="text-sm text-fg-muted">
          {notice}
        </p>
      )}
      <div className="flex flex-wrap gap-2">
        <Button onClick={save} loading={busy === "save"} disabled={!baseUrl || (!key && !keepsKey) || (!chatModel && !imageModel) || busy !== null}>
          Enregistrer sur cet appareil
        </Button>
        {saved?.configured && (
          <Button variant="dangerOutline" onClick={remove} loading={busy === "remove"} disabled={busy !== null}>
            Supprimer la clé
          </Button>
        )}
      </div>
    </section>
  );
}
