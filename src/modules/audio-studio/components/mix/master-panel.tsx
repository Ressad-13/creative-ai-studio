"use client";

import { useState } from "react";
import { Alert } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Select } from "@/components/ui/select";
import { Switch } from "@/components/ui/switch";
import { Slider } from "@/modules/photo-studio/tools/slider";
import { offlineSupported, renderMix } from "../../mix-engine";
import { integratedLoudness, normalizationGainDb, samplePeakDb } from "../../model/dsp/loudness";
import { MASTER_GAIN_DB_RANGE, setMaster, type AudioMix } from "../../model/mix";
import { channelsOf } from "../clean-panel";
import { formatGain } from "../edit-panels";

const TARGETS = [
  { value: -14, label: "-14 LUFS (streaming)" },
  { value: -16, label: "-16 LUFS (podcast)" },
  { value: -23, label: "-23 LUFS (diffusion EBU R128)" },
];


interface MasterPanelProps {
  mix: AudioMix;
  buffers: ReadonlyMap<string, AudioBuffer>;
  ready: boolean;
  disabled: boolean;
  previewMix: (mix: AudioMix) => void;
  commitMix: (mix: AudioMix) => void;
}

/** Master bus: gain, limiter and a loudness normalization measured in this browser. */
export function MasterPanel({ mix, buffers, ready, disabled, previewMix, commitMix }: MasterPanelProps) {
  const [target, setTarget] = useState(-14);
  const [measuring, setMeasuring] = useState(false);
  const [measure, setMeasure] = useState<{ lufs: number; peakDb: number } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const { master } = mix;
  const canRender = ready && mix.clips.length > 0 && offlineSupported();

  const normalize = async () => {
    setMeasuring(true);
    setError(null);
    try {
      // Measured before the master (gain 0 dB, no limiter): the gain sets the target loudness.
      const rendered = await renderMix(setMaster(mix, { gainDb: 0, limiter: null }), buffers);
      const channels = channelsOf(rendered);
      const lufs = integratedLoudness(channels, rendered.sampleRate);
      setMeasure({ lufs, peakDb: samplePeakDb(channels) });
      const gain = normalizationGainDb(lufs, target, MASTER_GAIN_DB_RANGE.min, MASTER_GAIN_DB_RANGE.max);
      if (gain === null) setError("Le mix est silencieux : il n'y a rien à normaliser.");
      else commitMix(setMaster(mix, { gainDb: gain, limiter: master.limiter ?? { ceilingDb: -1, releaseMs: 100 } }));
    } catch {
      setError("Le mix n'a pas pu être calculé dans ce navigateur.");
    } finally {
      setMeasuring(false);
    }
  };

  return (
    <section aria-labelledby="mix-master-title" className="flex flex-col gap-4 rounded-lg border border-line bg-surface p-4">
      <h2 id="mix-master-title" className="text-sm font-semibold text-fg">
        Sortie
      </h2>
      <Slider
        label="Gain général"
        value={master.gainDb}
        min={MASTER_GAIN_DB_RANGE.min}
        max={MASTER_GAIN_DB_RANGE.max}
        step={0.1}
        disabled={disabled}
        format={formatGain}
        onInput={(value) => previewMix(setMaster(mix, { ...master, gainDb: value }))}
        onCommit={() => commitMix(mix)}
      />
      <Switch
        label="Limiteur"
        description="Aperçu : un compresseur rapide 20:1 (approximatif). Export : un limiteur de crête, aucun échantillon au-dessus du plafond."
        checked={master.limiter !== null}
        disabled={disabled}
        onCheckedChange={(on) => commitMix(setMaster(mix, { ...master, limiter: on ? { ceilingDb: -1, releaseMs: 100 } : null }))}
      />
      {master.limiter && (
        <Slider
          label="Plafond"
          value={master.limiter.ceilingDb}
          min={-12}
          max={0}
          step={0.1}
          disabled={disabled}
          format={(value) => `${value.toFixed(1)} dBFS`}
          onInput={(value) => previewMix(setMaster(mix, { ...master, limiter: { ...master.limiter!, ceilingDb: value } }))}
          onCommit={() => commitMix(mix)}
        />
      )}
      <div className="flex flex-col gap-2 border-t border-line pt-4">
        <label className="flex flex-col gap-1 text-sm text-fg">
          Volume cible
          <Select value={String(target)} onChange={(event) => setTarget(Number(event.target.value))}>
            {TARGETS.map((option) => (
              <option key={option.value} value={option.value}>
                {option.label}
              </option>
            ))}
          </Select>
        </label>
        <Button variant="secondary" className="self-start" disabled={disabled || !canRender} loading={measuring} onClick={() => void normalize()}>
          {measuring ? "Mesure…" : "Mesurer et normaliser"}
        </Button>
        {measure && (
          <p className="text-sm text-fg" data-testid="loudness-result" aria-live="polite">
            Mix avant la sortie : {Number.isFinite(measure.lufs) ? `${measure.lufs.toFixed(1)} LUFS` : "silencieux"}, crête{" "}
            {Number.isFinite(measure.peakDb) ? `${measure.peakDb.toFixed(1)} dBFS` : "—"}.
          </p>
        )}
        <p className="text-xs text-fg-subtle">
          Approximation : volume intégré calculé dans ce navigateur avec la pondération K et le seuillage ITU-R BS.1770, pas un appareil certifié ; la crête est celle des
          échantillons, pas la crête réelle. Le gain est réglé sur la sortie et le limiteur est activé à -1 dBFS.
        </p>
        {error && (
          <Alert tone="warning" title="Normalisation">
            {error}
          </Alert>
        )}
      </div>
    </section>
  );
}
