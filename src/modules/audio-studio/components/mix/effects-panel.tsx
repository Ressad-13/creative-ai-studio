"use client";

import { Button } from "@/components/ui/button";
import { Icon } from "@/components/ui/icon";
import { Select } from "@/components/ui/select";
import { Switch } from "@/components/ui/switch";
import { Slider } from "@/modules/photo-studio/tools/slider";
import { EQ_BAND_TYPES, MAX_EQ_BANDS, type CompressorSettings, type EqBand, type EqBandType, type ReverbSettings, type TrackEffects } from "../../model/mix";
import { formatGain } from "../edit-panels";

const BAND_LABELS: Record<EqBandType, string> = {
  highpass: "High-pass",
  lowshelf: "Plateau grave",
  peaking: "Cloche",
  highshelf: "Plateau aigu",
  lowpass: "Low-pass",
};

export const DEFAULT_COMPRESSOR: CompressorSettings = {
  thresholdDb: -18,
  ratio: 3,
  attackMs: 10,
  releaseMs: 150,
  kneeDb: 6,
  makeupDb: 2,
};
export const DEFAULT_REVERB: ReverbSettings = {
  mix: 0.2,
  decayS: 1.8,
  preDelayMs: 15,
};
/** Voice preset: rumble removed below 80 Hz, a little presence, gentle compression. */
export const VOICE_PRESET: TrackEffects = {
  eq: [
    { type: "highpass", frequencyHz: 80, gainDb: 0, q: 0.71 },
    { type: "peaking", frequencyHz: 3000, gainDb: 2, q: 1 },
  ],
  compressor: DEFAULT_COMPRESSOR,
  reverb: null,
};

const formatHz = (value: number) => (value >= 1000 ? `${(value / 1000).toFixed(value >= 10_000 ? 1 : 2)} kHz` : `${Math.round(value)} Hz`);
/** Frequency sliders move on a log scale (0..1000 -> 20 Hz..20 kHz). */
const toLog = (hz: number) => Math.round((Math.log10(hz / 20) / 3) * 1000);
const fromLog = (value: number) => Math.round(20 * 10 ** ((value / 1000) * 3));

interface EffectsPanelProps {
  trackName: string;
  effects: TrackEffects;
  disabled: boolean;
  preview: (effects: TrackEffects) => void;
  /** Commits `effects`, or the current preview when omitted. */
  commit: (effects?: TrackEffects) => void;
}

/** Track effects: parametric EQ, compressor and reverb (non-destructive, Web Audio nodes). */
export function EffectsPanel({ trackName, effects, disabled, preview, commit }: EffectsPanelProps) {
  const setBand = (index: number, band: EqBand) => effects.eq.map((item, i) => (i === index ? band : item));
  return (
    <section aria-label={`Effets de ${trackName}`} className="flex flex-col gap-4 border-t border-line pt-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h3 className="text-xs font-medium tracking-[0.08em] text-fg-muted uppercase">Effets</h3>
        <Button variant="ghost" size="sm" className="h-11" disabled={disabled} onClick={() => commit(VOICE_PRESET)}>
          Préréglage voix
        </Button>
      </div>

      <fieldset className="flex flex-col gap-3">
        <legend className="mb-1 text-sm font-medium text-fg">Égaliseur paramétrique</legend>
        {effects.eq.length === 0 && <p className="text-xs text-fg-subtle">Aucune bande : l&apos;égaliseur est coupé.</p>}
        {effects.eq.map((band, index) => (
          <div key={index} className="flex flex-col gap-2 rounded-md border border-line p-2" data-testid="eq-band">
            <div className="flex items-center gap-2">
              <label className="flex flex-1 flex-col gap-1 text-xs text-fg-muted">
                Type de la bande {index + 1}
                <Select
                  value={band.type}
                  disabled={disabled}
                  onChange={(event) =>
                    commit({
                      ...effects,
                      eq: setBand(index, {
                        ...band,
                        type: event.target.value as EqBandType,
                      }),
                    })
                  }
                >
                  {EQ_BAND_TYPES.map((type) => (
                    <option key={type} value={type}>
                      {BAND_LABELS[type]}
                    </option>
                  ))}
                </Select>
              </label>
              <Button
                variant="ghost"
                size="iconSm"
                className="mt-4 size-11"
                aria-label={`Retirer la bande ${index + 1}`}
                disabled={disabled}
                onClick={() =>
                  commit({
                    ...effects,
                    eq: effects.eq.filter((_, i) => i !== index),
                  })
                }
              >
                <Icon name="close" size={16} />
              </Button>
            </div>
            <Slider
              label={`Fréquence de la bande ${index + 1}`}
              value={toLog(band.frequencyHz)}
              min={0}
              max={1000}
              step={1}
              disabled={disabled}
              format={(value) => formatHz(fromLog(value))}
              onInput={(value) =>
                preview({
                  ...effects,
                  eq: setBand(index, { ...band, frequencyHz: fromLog(value) }),
                })
              }
              onCommit={() => commit()}
            />
            {(band.type === "peaking" || band.type === "lowshelf" || band.type === "highshelf") && (
              <Slider
                label={`Gain de la bande ${index + 1}`}
                value={band.gainDb}
                min={-24}
                max={24}
                step={0.5}
                disabled={disabled}
                format={formatGain}
                onInput={(value) =>
                  preview({
                    ...effects,
                    eq: setBand(index, { ...band, gainDb: value }),
                  })
                }
                onCommit={() => commit()}
              />
            )}
            {band.type !== "lowshelf" && band.type !== "highshelf" && (
              <Slider
                label={`Q de la bande ${index + 1}`}
                value={band.q}
                min={0.1}
                max={18}
                step={0.01}
                disabled={disabled}
                format={(value) => value.toFixed(2)}
                onInput={(value) =>
                  preview({
                    ...effects,
                    eq: setBand(index, { ...band, q: value }),
                  })
                }
                onCommit={() => commit()}
              />
            )}
          </div>
        ))}
        <Button
          variant="secondary"
          size="sm"
          className="h-11 self-start"
          disabled={disabled || effects.eq.length >= MAX_EQ_BANDS}
          onClick={() =>
            commit({
              ...effects,
              eq: [...effects.eq, { type: "peaking", frequencyHz: 1000, gainDb: 0, q: 1 }],
            })
          }
        >
          <Icon name="plus" size={16} />
          Ajouter une bande
        </Button>
      </fieldset>

      <fieldset className="flex flex-col gap-2">
        <legend className="sr-only">Compresseur</legend>
        <Switch
          label="Compresseur"
          checked={effects.compressor !== null}
          disabled={disabled}
          onCheckedChange={(on) => commit({ ...effects, compressor: on ? DEFAULT_COMPRESSOR : null })}
        />
        {effects.compressor && (
          <CompressorControls
            value={effects.compressor}
            disabled={disabled}
            onInput={(compressor) => preview({ ...effects, compressor })}
            onCommit={() => commit()}
          />
        )}
      </fieldset>

      <fieldset className="flex flex-col gap-2">
        <legend className="sr-only">Réverbération</legend>
        <Switch
          label="Réverbération"
          description="Convolution avec une réponse impulsionnelle générée (une pièce générique)."
          checked={effects.reverb !== null}
          disabled={disabled}
          onCheckedChange={(on) => commit({ ...effects, reverb: on ? DEFAULT_REVERB : null })}
        />
        {effects.reverb && (
          <>
            <Slider
              label="Dosage de la réverbération"
              value={effects.reverb.mix}
              min={0}
              max={1}
              step={0.01}
              disabled={disabled}
              format={(value) => `${Math.round(value * 100)} %`}
              onInput={(value) =>
                preview({
                  ...effects,
                  reverb: { ...effects.reverb!, mix: value },
                })
              }
              onCommit={() => commit()}
            />
            <Slider
              label="Durée de la réverbération"
              value={effects.reverb.decayS}
              min={0.1}
              max={8}
              step={0.1}
              disabled={disabled}
              format={(value) => `${value.toFixed(1)} s`}
              onInput={(value) =>
                preview({
                  ...effects,
                  reverb: { ...effects.reverb!, decayS: value },
                })
              }
              onCommit={() => commit()}
            />
            <Slider
              label="Pré-délai"
              value={effects.reverb.preDelayMs}
              min={0}
              max={250}
              step={1}
              disabled={disabled}
              format={(value) => `${Math.round(value)} ms`}
              onInput={(value) =>
                preview({
                  ...effects,
                  reverb: { ...effects.reverb!, preDelayMs: value },
                })
              }
              onCommit={() => commit()}
            />
          </>
        )}
      </fieldset>
    </section>
  );
}

function CompressorControls({
  value,
  disabled,
  onInput,
  onCommit,
}: {
  value: CompressorSettings;
  disabled: boolean;
  onInput: (value: CompressorSettings) => void;
  onCommit: () => void;
}) {
  const slider = (key: keyof CompressorSettings, label: string, min: number, max: number, step: number, format: (value: number) => string) => (
    <Slider
      key={key}
      label={label}
      value={value[key]}
      min={min}
      max={max}
      step={step}
      disabled={disabled}
      format={format}
      onInput={(next) => onInput({ ...value, [key]: next })}
      onCommit={onCommit}
    />
  );
  return (
    <>
      {slider("thresholdDb", "Seuil", -60, 0, 0.5, (v) => `${v.toFixed(1)} dB`)}
      {slider("ratio", "Ratio", 1, 20, 0.1, (v) => `${v.toFixed(1)}:1`)}
      {slider("attackMs", "Attaque", 0, 200, 0.5, (v) => `${v.toFixed(1)} ms`)}
      {slider("releaseMs", "Relâchement", 10, 1000, 1, (v) => `${Math.round(v)} ms`)}
      {slider("kneeDb", "Coude", 0, 40, 0.5, (v) => `${v.toFixed(1)} dB`)}
      {slider("makeupDb", "Make-up gain", 0, 24, 0.5, formatGain)}
    </>
  );
}
