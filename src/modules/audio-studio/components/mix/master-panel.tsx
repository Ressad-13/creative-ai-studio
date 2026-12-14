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
import { formatGain } from "../edit-panels";

const TARGETS = [
  { value: -14, label: "-14 LUFS (streaming)" },
  { value: -16, label: "-16 LUFS (podcast)" },
  { value: -23, label: "-23 LUFS (broadcast EBU R128)" },
];

export const channelsOf = (buffer: AudioBuffer) => Array.from({ length: buffer.numberOfChannels }, (_, index) => buffer.getChannelData(index));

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
      if (gain === null) setError("The mix is silent: there is nothing to normalize.");
      else commitMix(setMaster(mix, { gainDb: gain, limiter: master.limiter ?? { ceilingDb: -1, releaseMs: 100 } }));
    } catch {
      setError("The mix could not be rendered in this browser.");
    } finally {
      setMeasuring(false);
    }
  };

  return (
    <section aria-labelledby="mix-master-title" className="flex flex-col gap-4 rounded-lg border border-line bg-surface p-4">
      <h2 id="mix-master-title" className="text-sm font-semibold text-fg">
        Master
      </h2>
      <Slider
        label="Master gain"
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
        label="Limiter"
        description="Preview: a fast 20:1 compressor (approximate). Export: a sample-peak limiter, no sample above the ceiling."
        checked={master.limiter !== null}
        disabled={disabled}
        onCheckedChange={(on) => commitMix(setMaster(mix, { ...master, limiter: on ? { ceilingDb: -1, releaseMs: 100 } : null }))}
      />
      {master.limiter && (
        <Slider
          label="Ceiling"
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
          Loudness target
          <Select value={String(target)} onChange={(event) => setTarget(Number(event.target.value))}>
            {TARGETS.map((option) => (
              <option key={option.value} value={option.value}>
                {option.label}
              </option>
            ))}
          </Select>
        </label>
        <Button variant="secondary" className="self-start" disabled={disabled || !canRender} loading={measuring} onClick={() => void normalize()}>
          {measuring ? "Measuring…" : "Measure and normalize"}
        </Button>
        {measure && (
          <p className="text-sm text-fg" data-testid="loudness-result" aria-live="polite">
            Mix before the master: {Number.isFinite(measure.lufs) ? `${measure.lufs.toFixed(1)} LUFS` : "silent"}, sample peak{" "}
            {Number.isFinite(measure.peakDb) ? `${measure.peakDb.toFixed(1)} dBFS` : "—"}.
          </p>
        )}
        <p className="text-xs text-fg-subtle">
          Approximation: integrated loudness computed in this browser with the ITU-R BS.1770 K-weighting and gating, not a certified meter; the peak is the sample
          peak, not the true peak. The gain is set on the master and the limiter is switched on at -1 dBFS.
        </p>
        {error && (
          <Alert tone="warning" title="Normalization">
            {error}
          </Alert>
        )}
      </div>
    </section>
  );
}
