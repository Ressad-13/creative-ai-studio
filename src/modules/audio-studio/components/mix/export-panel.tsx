"use client";

import { useState } from "react";
import { Alert } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Select } from "@/components/ui/select";
import { Switch } from "@/components/ui/switch";
import { formatBytes } from "@/modules/media/format";
import type { Media } from "@/types/media";
import { offlineSupported, renderMix } from "../../mix-engine";
import { limitPeaks } from "../../model/dsp/limiter";
import { samplePeakDb } from "../../model/dsp/loudness";
import { encodeWav, type WavBitDepth } from "../../model/dsp/wav";
import type { AudioMix } from "../../model/mix";
import { formatTime } from "../../model/operations";
import { channelsOf } from "../clean-panel";

interface ExportPanelProps {
  projectName: string;
  mix: AudioMix;
  buffers: ReadonlyMap<string, AudioBuffer>;
  ready: boolean;
  disabled: boolean;
  saveFile: (file: File) => Promise<Media>;
}

export function exportFilename(projectName: string): string {
  const base = projectName.normalize("NFKD").replace(/[^\w-]+/g, "-").replace(/-+/g, "-").replace(/^-|-$/g, "") || "mix";
  return `${base}-mix.wav`;
}

/**
 * Real export of the mix: rendered in an OfflineAudioContext (the same graph
 * as the preview), the master limiter applied as a sample-peak limiter in JS,
 * encoded to PCM WAV in JS, downloaded and optionally saved as a new media.
 */
export function ExportPanel({ projectName, mix, buffers, ready, disabled, saveFile }: ExportPanelProps) {
  const [bitDepth, setBitDepth] = useState<WavBitDepth>(16);
  const [sampleRate, setSampleRate] = useState(48_000);
  const [save, setSave] = useState(true);
  const [busy, setBusy] = useState<"render" | "save" | null>(null);
  const [result, setResult] = useState<{ filename: string; bytes: number; durationMs: number; peakDb: number; saved: Media | null } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const supported = offlineSupported();

  const run = async () => {
    setBusy("render");
    setError(null);
    setResult(null);
    try {
      const rendered = await renderMix(mix, buffers, sampleRate);
      const channels = channelsOf(rendered).map((channel) => Float32Array.from(channel));
      if (mix.master.limiter) limitPeaks(channels, rendered.sampleRate, mix.master.limiter.ceilingDb, mix.master.limiter.releaseMs);
      const bytes = encodeWav(channels, rendered.sampleRate, bitDepth);
      const filename = exportFilename(projectName);
      const file = new File([bytes], filename, { type: "audio/wav" });
      const url = URL.createObjectURL(file);
      const link = document.createElement("a");
      link.href = url;
      link.download = filename;
      document.body.append(link);
      link.click();
      link.remove();
      setTimeout(() => URL.revokeObjectURL(url), 60_000);
      const summary = { filename, bytes: bytes.byteLength, durationMs: (rendered.length / rendered.sampleRate) * 1000, peakDb: samplePeakDb(channels), saved: null };
      setResult(summary);
      if (save) {
        setBusy("save");
        const media = await saveFile(file);
        setResult({ ...summary, saved: media });
      }
    } catch (problem) {
      setError(problem instanceof Error && problem.message ? problem.message : "Le mix n'a pas pu être exporté dans ce navigateur.");
    } finally {
      setBusy(null);
    }
  };

  return (
    <section aria-labelledby="mix-export-title" className="flex flex-col gap-3 rounded-lg border border-line bg-surface p-4">
      <h2 id="mix-export-title" className="text-sm font-semibold text-fg">
        Exporter
      </h2>
      <div className="grid grid-cols-2 gap-2">
        <label className="flex flex-col gap-1 text-sm text-fg">
          Profondeur
          <Select value={String(bitDepth)} onChange={(event) => setBitDepth(Number(event.target.value) as WavBitDepth)}>
            <option value="16">PCM 16 bits</option>
            <option value="24">PCM 24 bits</option>
          </Select>
        </label>
        <label className="flex flex-col gap-1 text-sm text-fg">
          Fréquence d&apos;échantillonnage
          <Select value={String(sampleRate)} onChange={(event) => setSampleRate(Number(event.target.value))}>
            <option value="44100">44.1 kHz</option>
            <option value="48000">48 kHz</option>
          </Select>
        </label>
      </div>
      <Switch label="L'enregistrer aussi dans la bibliothèque" checked={save} onCheckedChange={setSave} />
      <Button variant="primary" className="self-start" disabled={disabled || !ready || !supported || mix.clips.length === 0 || busy !== null} loading={busy !== null} onClick={() => void run()}>
        {busy === "render" ? "Rendu…" : busy === "save" ? "Enregistrement dans la bibliothèque…" : "Exporter en WAV"}
      </Button>
      {!supported && <p className="text-xs text-fg-subtle">Ce navigateur ne sait pas calculer le son hors temps réel : le mix ne peut pas être exporté ici.</p>}
      {result && (
        <p className="text-sm text-fg" data-testid="export-result" aria-live="polite">
          {result.filename}: {formatTime(result.durationMs, 2)}, {formatBytes(result.bytes)}, crête{" "}
          {Number.isFinite(result.peakDb) ? `${result.peakDb.toFixed(1)} dBFS` : "silencieux"}.{result.saved ? " Enregistré dans ta bibliothèque." : ""}
        </p>
      )}
      {error && (
        <Alert tone="warning" title="Exporter">
          {error}
        </Alert>
      )}
    </section>
  );
}
