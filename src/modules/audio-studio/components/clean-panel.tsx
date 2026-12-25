"use client";

import { useEffect, useRef, useState } from "react";
import { Alert } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Switch } from "@/components/ui/switch";
import { UploadQueueList } from "@/modules/media/components/upload-queue-list";
import { Slider } from "@/modules/photo-studio/tools/slider";
import type { MediaApi } from "@/services/media/media-api";
import type { Media } from "@/types/media";
import { audioContext, peaksOf } from "../audio-engine";
import { toMono } from "../model/dsp/fft";
import { estimateKey, type KeyEstimate } from "../model/dsp/key";
import { cleanUpChannels } from "../model/dsp/noise-gate";
import { estimateTempo, type TempoEstimate } from "../model/dsp/tempo";
import { formatTime } from "../model/operations";
import { trimmedRange, type AudioEditState } from "../model/state";
import { rememberRecording } from "../use-recordings";
import { useSaveAudio, wavFile } from "../use-save-audio";
import type { Selection } from "./waveform-view";

/** Longest passage analysed for tempo and key (keeps the page responsive on phones). */
export const MAX_ANALYSIS_MS = 3 * 60 * 1000;
/** Longest recording cleaned in the browser. */
export const MAX_CLEAN_MS = 15 * 60 * 1000;

const nextFrame = () => new Promise<void>((resolve) => setTimeout(resolve, 30));

export function channelsOf(buffer: AudioBuffer): Float32Array[] {
  return Array.from({ length: buffer.numberOfChannels }, (_, index) => buffer.getChannelData(index));
}

interface CleanPanelProps {
  api: MediaApi;
  projectId: string;
  buffer: AudioBuffer;
  sourceFilename: string | null;
  state: AudioEditState;
  durationMs: number;
  selection: Selection | null;
  disabled: boolean;
  /** The cleaned recording was saved as a new media: use it as the recording. */
  onUseCleaned: (media: Media) => void;
}

/** Tempo and key estimates, and the voice clean-up (spectral gate + high-pass) saved as a new recording. */
export function CleanPanel({ api, projectId, buffer, sourceFilename, state, durationMs, selection, disabled, onUseCleaned }: CleanPanelProps) {
  const [analysis, setAnalysis] = useState<{ tempo: TempoEstimate | null; key: KeyEstimate | null; fromMs: number; toMs: number } | null>(null);
  const [busy, setBusy] = useState<"analyze" | "clean" | null>(null);
  const [reductionDb, setReductionDb] = useState(18);
  const [thresholdDb, setThresholdDb] = useState(6);
  const [highPass, setHighPass] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const { queue, items, saveFile } = useSaveAudio(api, projectId);
  const mounted = useRef(true);
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);


  const { startMs, endMs } = trimmedRange(state, durationMs);
  const rate = buffer.sampleRate;
  const noise = selection && selection.endMs - selection.startMs >= 100 ? selection : null;

  const analyze = async () => {
    setBusy("analyze");
    setError(null);
    await nextFrame();
    const from = selection ?? { startMs, endMs };
    const toMs = Math.min(from.endMs, from.startMs + MAX_ANALYSIS_MS);
    const mono = toMono(channelsOf(buffer)).subarray(Math.floor((from.startMs / 1000) * rate), Math.floor((toMs / 1000) * rate));
    const result = { tempo: estimateTempo(mono, rate), key: estimateKey(mono, rate), fromMs: from.startMs, toMs };
    if (!mounted.current) return;
    setAnalysis(result);
    setBusy(null);
  };

  const clean = async () => {
    if (!noise) return;
    setBusy("clean");
    setError(null);
    await nextFrame();
    try {
      const channels = cleanUpChannels(channelsOf(buffer), rate, Math.floor((noise.startMs / 1000) * rate), Math.floor((noise.endMs / 1000) * rate), {
        reductionDb,
        thresholdDb,
        highPassHz: highPass ? 80 : null,
      });
      const base = (sourceFilename ?? "recording").replace(/\.[a-z0-9]+$/i, "");
      const media = await saveFile(wavFile(channels, rate, `${base}-cleaned.wav`));
      const cleaned = audioContext().createBuffer(channels.length, channels[0].length, rate);
      channels.forEach((channel, index) => cleaned.copyToChannel(channel as Float32Array<ArrayBuffer>, index));
      rememberRecording(media.id, cleaned, await peaksOf(cleaned));
      if (!mounted.current) return;
      onUseCleaned(media);
    } catch (problem) {
      if (mounted.current) setError(problem instanceof Error ? problem.message : "Le nettoyage a échoué.");
    } finally {
      if (mounted.current) setBusy(null);
    }
  };

  return (
    <div className="flex flex-col gap-5">
      <section aria-labelledby="audio-analysis-title" className="flex flex-col gap-2">
        <h3 id="audio-analysis-title" className="text-xs font-medium tracking-[0.08em] text-fg-muted uppercase">
          Tempo et tonalité
        </h3>
        <p className="text-xs text-fg-subtle">
          Estimations calculées dans ce navigateur sur {selection ? "la sélection" : "l'enregistrement coupé"} ({MAX_ANALYSIS_MS / 60000} minutes au maximum) : détection des attaques
          et autocorrélation pour le tempo, profil de chroma comparé aux profils de Krumhansl pour la tonalité. Elles peuvent se tromper (tempo double ou moitié, tonalités
          relatives).
        </p>
        <Button variant="secondary" className="self-start" disabled={disabled || busy !== null} loading={busy === "analyze"} onClick={() => void analyze()}>
          {busy === "analyze" ? "Analyse…" : "Estimer le tempo et la tonalité"}
        </Button>
        {analysis && (
          <dl className="grid grid-cols-2 gap-2 text-sm" data-testid="analysis-result" aria-live="polite">
            <div>
              <dt className="text-xs text-fg-muted">Tempo estimé</dt>
              <dd className="font-mono text-fg tabular-nums" data-testid="estimated-tempo">
                {analysis.tempo ? `≈ ${Math.round(analysis.tempo.bpm)} BPM` : "Aucun rythme régulier trouvé"}
              </dd>
              {analysis.tempo && <dd className="text-xs text-fg-subtle">Confidence {Math.round(analysis.tempo.confidence * 100)} %</dd>}
            </div>
            <div>
              <dt className="text-xs text-fg-muted">Tonalité estimée</dt>
              <dd className="text-fg" data-testid="estimated-key">
                {analysis.key ? analysis.key.name : "Aucune tonalité trouvée"}
              </dd>
              {analysis.key && <dd className="text-xs text-fg-subtle">{analysis.key.margin < 0.05 ? "Incertain" : `Correlation ${analysis.key.correlation.toFixed(2)}`}</dd>}
            </div>
            <p className="col-span-2 text-xs text-fg-subtle">
              Analysed {formatTime(analysis.fromMs, 2)} – {formatTime(analysis.toMs, 2)}.
            </p>
          </dl>
        )}
      </section>

      <section aria-labelledby="audio-clean-title" className="flex flex-col gap-2 border-t border-line pt-4">
        <h3 id="audio-clean-title" className="text-xs font-medium tracking-[0.08em] text-fg-muted uppercase">
          Nettoyage de la voix
        </h3>
        <p className="text-xs text-fg-subtle">
          Sélectionne sur la forme d&apos;onde un passage avec seulement le bruit de fond (sans voix) : son spectre devient le profil de bruit. Une porte spectrale baisse ensuite ce qui reste sous
          ce profil, et un filtre passe-haut enlève les grondements. Le résultat est enregistré comme nouvel enregistrement WAV ; l&apos;original reste dans ta bibliothèque.
        </p>
        <p className="text-sm text-fg" data-testid="noise-profile">
          Profil de bruit : {noise ? `${formatTime(noise.startMs, 2)} – ${formatTime(noise.endMs, 2)}` : "sélectionne au moins 0,1 s sur la forme d'onde"}
        </p>
        <Slider label="Réduction du bruit" value={reductionDb} min={6} max={40} step={1} disabled={disabled} format={(v) => `${v} dB`} onInput={setReductionDb} onCommit={() => undefined} />
        <Slider
          label="Marge de sensibilité"
          value={thresholdDb}
          min={0}
          max={15}
          step={0.5}
          disabled={disabled}
          format={(v) => `${v.toFixed(1)} dB au-dessus du bruit`}
          onInput={setThresholdDb}
          onCommit={() => undefined}
        />
        <Switch label="Filtre passe-haut à 80 Hz" checked={highPass} disabled={disabled} onCheckedChange={setHighPass} />
        <Button
          variant="primary"
          className="self-start"
          disabled={disabled || busy !== null || !noise || buffer.duration * 1000 > MAX_CLEAN_MS}
          loading={busy === "clean"}
          onClick={() => void clean()}
        >
          {busy === "clean" ? "Nettoyage et sauvegarde…" : "Nettoyer et enregistrer comme nouvel enregistrement"}
        </Button>
        {buffer.duration * 1000 > MAX_CLEAN_MS && <p className="text-xs text-fg-subtle">Les enregistrements de plus de 15 minutes ne sont pas nettoyés dans le navigateur.</p>}
        {items.length > 0 && (
          <UploadQueueList
            items={items}
            onPause={(id) => queue.pause(id)}
            onResume={(id) => queue.resume(id)}
            onCancel={(id) => void queue.cancel(id)}
            onClearFinished={() => queue.clearFinished()}
          />
        )}
        {error && (
          <Alert tone="warning" title="Nettoyage">
            {error}
          </Alert>
        )}
      </section>
    </div>
  );
}
