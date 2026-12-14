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
      if (mounted.current) setError(problem instanceof Error ? problem.message : "The clean-up failed.");
    } finally {
      if (mounted.current) setBusy(null);
    }
  };

  return (
    <div className="flex flex-col gap-5">
      <section aria-labelledby="audio-analysis-title" className="flex flex-col gap-2">
        <h3 id="audio-analysis-title" className="text-xs font-medium tracking-[0.08em] text-fg-muted uppercase">
          Tempo and key
        </h3>
        <p className="text-xs text-fg-subtle">
          Estimates computed in this browser on {selection ? "the selection" : "the trimmed recording"} (at most {MAX_ANALYSIS_MS / 60000} minutes): onset detection
          with autocorrelation for the tempo, a chroma profile compared with Krumhansl key profiles for the key. They can be wrong (double or half tempo, relative
          keys).
        </p>
        <Button variant="secondary" className="self-start" disabled={disabled || busy !== null} loading={busy === "analyze"} onClick={() => void analyze()}>
          {busy === "analyze" ? "Analysing…" : "Estimate tempo and key"}
        </Button>
        {analysis && (
          <dl className="grid grid-cols-2 gap-2 text-sm" data-testid="analysis-result" aria-live="polite">
            <div>
              <dt className="text-xs text-fg-muted">Estimated tempo</dt>
              <dd className="font-mono text-fg tabular-nums" data-testid="estimated-tempo">
                {analysis.tempo ? `≈ ${Math.round(analysis.tempo.bpm)} BPM` : "No regular beat found"}
              </dd>
              {analysis.tempo && <dd className="text-xs text-fg-subtle">Confidence {Math.round(analysis.tempo.confidence * 100)} %</dd>}
            </div>
            <div>
              <dt className="text-xs text-fg-muted">Estimated key</dt>
              <dd className="text-fg" data-testid="estimated-key">
                {analysis.key ? analysis.key.name : "No tonal content found"}
              </dd>
              {analysis.key && <dd className="text-xs text-fg-subtle">{analysis.key.margin < 0.05 ? "Uncertain" : `Correlation ${analysis.key.correlation.toFixed(2)}`}</dd>}
            </div>
            <p className="col-span-2 text-xs text-fg-subtle">
              Analysed {formatTime(analysis.fromMs, 2)} – {formatTime(analysis.toMs, 2)}.
            </p>
          </dl>
        )}
      </section>

      <section aria-labelledby="audio-clean-title" className="flex flex-col gap-2 border-t border-line pt-4">
        <h3 id="audio-clean-title" className="text-xs font-medium tracking-[0.08em] text-fg-muted uppercase">
          Voice clean-up
        </h3>
        <p className="text-xs text-fg-subtle">
          Select on the waveform a passage with background noise only (no voice): its spectrum is the noise profile. A spectral gate then lowers what stays under
          that profile, and a high-pass filter removes rumble. The result is saved as a new WAV recording; the original stays in your library.
        </p>
        <p className="text-sm text-fg" data-testid="noise-profile">
          Noise profile: {noise ? `${formatTime(noise.startMs, 2)} – ${formatTime(noise.endMs, 2)}` : "select at least 0.1 s on the waveform"}
        </p>
        <Slider label="Noise reduction" value={reductionDb} min={6} max={40} step={1} disabled={disabled} format={(v) => `${v} dB`} onInput={setReductionDb} onCommit={() => undefined} />
        <Slider
          label="Sensitivity margin"
          value={thresholdDb}
          min={0}
          max={15}
          step={0.5}
          disabled={disabled}
          format={(v) => `${v.toFixed(1)} dB above the noise`}
          onInput={setThresholdDb}
          onCommit={() => undefined}
        />
        <Switch label="High-pass filter at 80 Hz" checked={highPass} disabled={disabled} onCheckedChange={setHighPass} />
        <Button
          variant="primary"
          className="self-start"
          disabled={disabled || busy !== null || !noise || buffer.duration * 1000 > MAX_CLEAN_MS}
          loading={busy === "clean"}
          onClick={() => void clean()}
        >
          {busy === "clean" ? "Cleaning and saving…" : "Clean up and save as a new recording"}
        </Button>
        {buffer.duration * 1000 > MAX_CLEAN_MS && <p className="text-xs text-fg-subtle">Recordings longer than 15 minutes are not cleaned in the browser.</p>}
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
          <Alert tone="warning" title="Clean-up">
            {error}
          </Alert>
        )}
      </section>
    </div>
  );
}
