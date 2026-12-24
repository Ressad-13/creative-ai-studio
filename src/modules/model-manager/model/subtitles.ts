/**
 * Speech-recognition chunks → subtitle files (pure, unit-tested).
 *
 * Whisper returns chunks of text with [start, end] timestamps in seconds; the
 * last chunk's end can be null when the audio stops mid-sentence.
 */

export interface SpeechChunk {
  text: string;
  timestamp: [number, number | null];
}

export interface Cue {
  startMs: number;
  endMs: number;
  text: string;
}

/** Longest a cue stays on screen; longer chunks are split in parts of about equal words. */
export const MAX_CUE_MS = 7000;
const MIN_CUE_MS = 500;

/** Clean cues from chunks: trimmed, empty ones dropped, missing ends filled, overlaps removed, long ones split. */
export function cuesFromChunks(chunks: readonly SpeechChunk[], durationMs: number): Cue[] {
  const cues: Cue[] = [];
  for (const [index, chunk] of chunks.entries()) {
    const text = chunk.text.replace(/\s+/g, " ").trim();
    if (!text) continue;
    const startMs = Math.max(0, Math.round(chunk.timestamp[0] * 1000));
    const next = chunks[index + 1]?.timestamp[0];
    let endMs = chunk.timestamp[1] !== null ? Math.round(chunk.timestamp[1] * 1000) : next !== undefined ? Math.round(next * 1000) : durationMs;
    endMs = Math.min(Math.max(endMs, startMs + MIN_CUE_MS), Math.max(durationMs, startMs + MIN_CUE_MS));
    const previous = cues.at(-1);
    const start = previous && startMs < previous.endMs ? previous.endMs : startMs;
    if (endMs <= start) continue;
    cues.push(...splitCue({ startMs: start, endMs, text }));
  }
  return cues;
}

function splitCue(cue: Cue): Cue[] {
  const length = cue.endMs - cue.startMs;
  const words = cue.text.split(" ");
  const parts = Math.min(words.length, Math.ceil(length / MAX_CUE_MS));
  if (parts <= 1) return [cue];
  const out: Cue[] = [];
  const perPart = Math.ceil(words.length / parts);
  const step = length / parts;
  for (let part = 0; part < parts; part++) {
    const text = words.slice(part * perPart, (part + 1) * perPart).join(" ");
    if (!text) continue;
    out.push({ startMs: Math.round(cue.startMs + part * step), endMs: Math.round(cue.startMs + (part + 1) * step), text });
  }
  return out;
}

function clock(ms: number, separator: "," | "."): string {
  const total = Math.max(0, Math.round(ms));
  const hours = Math.floor(total / 3_600_000);
  const minutes = Math.floor((total % 3_600_000) / 60_000);
  const seconds = Math.floor((total % 60_000) / 1000);
  const millis = total % 1000;
  const pad = (value: number, size = 2) => String(value).padStart(size, "0");
  return `${pad(hours)}:${pad(minutes)}:${pad(seconds)}${separator}${pad(millis, 3)}`;
}

export function toSrt(cues: readonly Cue[]): string {
  return cues.map((cue, index) => `${index + 1}\n${clock(cue.startMs, ",")} --> ${clock(cue.endMs, ",")}\n${cue.text}\n`).join("\n");
}

export function toWebVtt(cues: readonly Cue[]): string {
  return `WEBVTT\n\n${cues.map((cue) => `${clock(cue.startMs, ".")} --> ${clock(cue.endMs, ".")}\n${cue.text}\n`).join("\n")}`;
}
