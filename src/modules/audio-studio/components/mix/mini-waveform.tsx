"use client";

import { useMemo } from "react";
import { resamplePeaks, type Peaks } from "../../model/waveform";

/** Waveform of a media range drawn as an SVG path (currentColor follows the theme). */
export function MiniWaveform({ peaks, fromMs, toMs, columns }: { peaks: Peaks; fromMs: number; toMs: number; columns: number }) {
  const path = useMemo(() => {
    const count = Math.max(2, Math.min(600, Math.round(columns)));
    const { min, max } = resamplePeaks(peaks, fromMs, toMs, count);
    let top = "";
    let bottom = "";
    for (let i = 0; i < count; i += 1) {
      top += `${i === 0 ? "M" : "L"}${i} ${(50 - max[i] * 48).toFixed(1)}`;
      bottom = `L${i} ${(50 - min[i] * 48).toFixed(1)}` + bottom;
    }
    return { d: `${top}${bottom}Z`, count };
  }, [peaks, fromMs, toMs, columns]);
  return (
    <svg
      viewBox={`0 0 ${path.count - 1} 100`}
      preserveAspectRatio="none"
      className="pointer-events-none absolute inset-0 h-full w-full"
      aria-hidden
      focusable="false"
    >
      <path d={path.d} fill="currentColor" opacity={0.55} />
    </svg>
  );
}
