"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { clipping, histogram, vectorscope, waveform } from "@/lib/color/scopes";

type ScopeKind = "histogram" | "waveform" | "vectorscope";

const KINDS: readonly { id: ScopeKind; label: string }[] = [
  { id: "histogram", label: "Histogramme" },
  { id: "waveform", label: "Forme d'onde" },
  { id: "vectorscope", label: "Vecteurscope" },
];

const SAMPLE_EDGE = 320;
const WIDTH = 256;
const HEIGHT = 128;

/**
 * Scopes of the picture on screen (histogram, luma waveform, vectorscope),
 * computed from its real pixels: the source canvas or video is drawn small
 * into an offscreen canvas and read back. Recomputed shortly after `watch`
 * changes (the edit state, the playhead...).
 */
export function ColorScopes({ source, watch }: { source: () => CanvasImageSource | null; watch: unknown }) {
  const [kind, setKind] = useState<ScopeKind>("histogram");
  const [summary, setSummary] = useState<string>("");
  const [unavailable, setUnavailable] = useState(false);
  const canvasRef = useRef<HTMLCanvasElement>(null);

  const draw = useCallback(() => {
    const element = source();
    const target = canvasRef.current;
    if (!element || !target) return;
    const width = "videoWidth" in element ? element.videoWidth : "width" in element ? Number(element.width) : 0;
    const height = "videoHeight" in element ? element.videoHeight : "height" in element ? Number(element.height) : 0;
    if (!width || !height) return;
    const scale = Math.min(1, SAMPLE_EDGE / Math.max(width, height));
    const sample = document.createElement("canvas");
    sample.width = Math.max(1, Math.round(width * scale));
    sample.height = Math.max(1, Math.round(height * scale));
    const sampleContext = sample.getContext("2d", { willReadFrequently: true });
    const context = target.getContext("2d");
    if (!sampleContext || !context) return;
    let buffer: ImageData;
    try {
      sampleContext.drawImage(element, 0, 0, sample.width, sample.height);
      buffer = sampleContext.getImageData(0, 0, sample.width, sample.height);
    } catch {
      // A picture from another origin cannot be read back by the page.
      setUnavailable(true);
      return;
    }
    setUnavailable(false);
    const pixels = { data: buffer.data, width: buffer.width, height: buffer.height };
    context.fillStyle = "#0b0b0d";
    context.fillRect(0, 0, WIDTH, HEIGHT);
    if (kind === "histogram") {
      const h = histogram(pixels);
      const max = Math.max(1, ...Array.from(h.luma), ...Array.from(h.red), ...Array.from(h.green), ...Array.from(h.blue));
      context.globalCompositeOperation = "lighter";
      const channels: [Uint32Array, string][] = [
        [h.red, "rgba(255,70,70,0.75)"],
        [h.green, "rgba(70,220,70,0.75)"],
        [h.blue, "rgba(80,120,255,0.75)"],
      ];
      for (const [counts, colour] of channels) {
        context.fillStyle = colour;
        for (let x = 0; x < 256; x++) {
          const bar = (Math.sqrt(counts[x] / max) * HEIGHT) | 0;
          context.fillRect(x, HEIGHT - bar, 1, bar);
        }
      }
      context.globalCompositeOperation = "source-over";
      const clip = clipping(h);
      setSummary(`Ombres bouchées ${(clip.shadows * 100).toFixed(1)} %, hautes lumières brûlées ${(clip.highlights * 100).toFixed(1)} %`);
    } else if (kind === "waveform") {
      const levels = HEIGHT;
      const counts = waveform(pixels, WIDTH, levels);
      const image = context.createImageData(WIDTH, HEIGHT);
      const max = Math.max(1, ...Array.from(counts));
      for (let x = 0; x < WIDTH; x++) {
        for (let level = 0; level < levels; level++) {
          const value = Math.min(255, Math.round(Math.sqrt(counts[x * levels + level] / max) * 400));
          const offset = ((HEIGHT - 1 - level) * WIDTH + x) * 4;
          image.data.set([value * 0.6, value, value * 0.6, 255], offset);
        }
      }
      context.putImageData(image, 0, 0);
      setSummary("Luminance de gauche à droite de l'image : en bas le noir, en haut le blanc.");
    } else {
      const size = HEIGHT;
      const counts = vectorscope(pixels, size);
      const image = context.createImageData(size, size);
      const max = Math.max(1, ...Array.from(counts));
      for (let i = 0; i < counts.length; i++) {
        const value = Math.min(255, Math.round(Math.sqrt(counts[i] / max) * 500));
        image.data.set([value * 0.7, value, value * 0.7, 255], i * 4);
      }
      context.putImageData(image, (WIDTH - size) / 2, 0);
      context.strokeStyle = "rgba(255,255,255,0.25)";
      context.beginPath();
      context.arc(WIDTH / 2, HEIGHT / 2, size / 2 - 1, 0, Math.PI * 2);
      context.moveTo(WIDTH / 2 - 4, HEIGHT / 2);
      context.lineTo(WIDTH / 2 + 4, HEIGHT / 2);
      context.stroke();
      // Skin-tone line (about 123° in the Cb/Cr plane).
      context.beginPath();
      context.moveTo(WIDTH / 2, HEIGHT / 2);
      context.lineTo(WIDTH / 2 - Math.cos((33 * Math.PI) / 180) * (size / 2), HEIGHT / 2 - Math.sin((33 * Math.PI) / 180) * (size / 2));
      context.stroke();
      setSummary("Répartition des couleurs : le centre est gris, la distance indique la saturation ; la ligne marque les tons de peau.");
    }
  }, [kind, source]);

  useEffect(() => {
    const timer = window.setTimeout(draw, 250);
    return () => window.clearTimeout(timer);
  }, [draw, watch]);

  return (
    <section aria-labelledby="scopes-title" className="flex flex-col gap-2" data-testid="color-scopes">
      <div className="flex items-center justify-between gap-2">
        <h3 id="scopes-title" className="text-xs font-medium tracking-[0.08em] text-fg-muted uppercase">
          Scopes
        </h3>
        <button type="button" className="min-h-11 rounded-md px-2 text-xs text-fg-muted hover:text-fg" onClick={draw}>
          Actualiser
        </button>
      </div>
      <div role="radiogroup" aria-label="Type de scope" className="grid grid-cols-3 gap-1">
        {KINDS.map((entry) => (
          <button
            key={entry.id}
            type="button"
            role="radio"
            aria-checked={kind === entry.id}
            onClick={() => setKind(entry.id)}
            className="min-h-11 rounded-md border border-transparent px-1 text-xs text-fg-muted aria-checked:border-line-strong aria-checked:bg-surface-raised aria-checked:text-fg"
          >
            {entry.label}
          </button>
        ))}
      </div>
      <canvas ref={canvasRef} width={WIDTH} height={HEIGHT} className="h-auto w-full rounded-md border border-line" role="img" aria-label={`${KINDS.find((entry) => entry.id === kind)?.label ?? kind} de l'image`} data-testid="scope-canvas" />
      <p className="text-xs text-fg-muted" data-testid="scope-summary" aria-live="polite">
        {unavailable ? "Les scopes ne peuvent pas lire cette image." : summary}
      </p>
    </section>
  );
}
