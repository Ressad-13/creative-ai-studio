import { MAX_IMPORT_ITEMS, MAX_TEXT_LENGTH, MAX_TIME_MS, type TextLayer } from "./timeline";

/**
 * SubRip (.srt) and WebVTT (.vtt) subtitles: a real parser (cue timings,
 * multi-line text, numbering, BOM, CRLF, WebVTT headers, NOTE / STYLE /
 * REGION blocks, cue settings and identifiers) and writers. Markup tags
 * (<i>, <b>, <c.x>, <v Name>, {\an8}) are removed from the text: the studio
 * stores plain text with its own style.
 */
export interface SubtitleCue {
  startMs: number;
  endMs: number;
  text: string;
}

export interface ParseResult {
  format: "srt" | "vtt";
  cues: SubtitleCue[];
  /** Problems met (1-based line numbers); the cues that could be read are kept. */
  warnings: { line: number; message: string }[];
}

const TIMING = /^\s*((?:\d+:)?\d{1,2}:\d{2}[.,]\d{1,3})\s*-->\s*((?:\d+:)?\d{1,2}:\d{2}[.,]\d{1,3})(?:\s+.*)?$/;

/** "01:02:03,456", "02:03.456", "1:02:03.4" -> milliseconds (null when invalid). */
export function parseTimestamp(value: string): number | null {
  const match = /^(?:(\d+):)?(\d{1,2}):(\d{2})[.,](\d{1,3})$/.exec(value.trim());
  if (!match) return null;
  const [, hours = "0", minutes, seconds, fraction] = match;
  if (Number(minutes) > 59 || Number(seconds) > 59) return null;
  const ms = Number(fraction.padEnd(3, "0"));
  return ((Number(hours) * 60 + Number(minutes)) * 60 + Number(seconds)) * 1000 + ms;
}

/** Plain text of a cue: tags and SRT positioning codes removed, entities decoded. */
export function cleanCueText(text: string): string {
  return text
    .replace(/\{\\[^}]*\}/g, "")
    .replace(/<[^>]*>/g, "")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&nbsp;/g, " ")
    .replace(/&lrm;|&rlm;/g, "")
    .replace(/&amp;/g, "&")
    .split("\n")
    .map((line) => line.trim())
    .join("\n")
    .trim();
}

/** Detects the format (a "WEBVTT" header) and parses. */
export function parseSubtitles(source: string): ParseResult {
  const text = source.replace(/^﻿/, "").replace(/\r\n?/g, "\n");
  return /^WEBVTT(?:[ \t].*)?(?:\n|$)/.test(text) ? parseBlocks(text, "vtt") : parseBlocks(text, "srt");
}

export const parseSrt = (source: string) => parseBlocks(source.replace(/^﻿/, "").replace(/\r\n?/g, "\n"), "srt");
export const parseVtt = (source: string) => parseBlocks(source.replace(/^﻿/, "").replace(/\r\n?/g, "\n"), "vtt");

function parseBlocks(text: string, format: "srt" | "vtt"): ParseResult {
  const lines = text.split("\n");
  const cues: SubtitleCue[] = [];
  const warnings: ParseResult["warnings"] = [];
  let index = 0;
  if (format === "vtt") {
    if (!/^WEBVTT/.test(lines[0] ?? "")) warnings.push({ line: 1, message: "En-tête WEBVTT manquant" });
    // The header block ends at the first blank line.
    while (index < lines.length && lines[index].trim() !== "") index += 1;
  }
  while (index < lines.length) {
    while (index < lines.length && lines[index].trim() === "") index += 1;
    if (index >= lines.length) break;
    const blockStart = index;
    const block: string[] = [];
    while (index < lines.length && lines[index].trim() !== "") block.push(lines[index++]);
    if (format === "vtt" && /^(NOTE|STYLE|REGION)(\s|$)/.test(block[0])) continue;
    const timingAt = block.findIndex((line) => line.includes("-->"));
    if (timingAt === -1 || timingAt > 1) {
      warnings.push({ line: blockStart + 1, message: "Aucun minutage trouvé ; bloc ignoré" });
      continue;
    }
    const match = TIMING.exec(block[timingAt]);
    const start = match ? parseTimestamp(match[1]) : null;
    const end = match ? parseTimestamp(match[2]) : null;
    if (start === null || end === null) {
      warnings.push({ line: blockStart + timingAt + 1, message: "Minutage invalide ; bloc ignoré" });
      continue;
    }
    if (end <= start) {
      warnings.push({ line: blockStart + timingAt + 1, message: "Le sous-titre finit avant de commencer ; bloc ignoré" });
      continue;
    }
    const body = cleanCueText(block.slice(timingAt + 1).join("\n"));
    if (!body) {
      warnings.push({ line: blockStart + 1, message: "Sous-titre vide ; ignoré" });
      continue;
    }
    cues.push({ startMs: start, endMs: end, text: body });
  }
  cues.sort((a, b) => a.startMs - b.startMs || a.endMs - b.endMs);
  return { format, cues, warnings };
}

function pad(value: number, size = 2) {
  return String(value).padStart(size, "0");
}

/** "HH:MM:SS,mmm" (SRT) or "HH:MM:SS.mmm" (WebVTT). */
export function formatTimestamp(ms: number, separator: "," | "."): string {
  const value = Math.max(0, Math.round(ms));
  const hours = Math.floor(value / 3_600_000);
  const minutes = Math.floor((value % 3_600_000) / 60_000);
  const seconds = Math.floor((value % 60_000) / 1000);
  return `${pad(hours)}:${pad(minutes)}:${pad(seconds)}${separator}${pad(value % 1000, 3)}`;
}

const blankLinesOut = (text: string) => text.split(/\r?\n/).filter((line) => line.trim() !== "").join("\n");

export function formatSrt(cues: readonly SubtitleCue[]): string {
  return cues
    .map((cue, index) => `${index + 1}\n${formatTimestamp(cue.startMs, ",")} --> ${formatTimestamp(cue.endMs, ",")}\n${blankLinesOut(cue.text)}\n`)
    .join("\n");
}

export function formatVtt(cues: readonly SubtitleCue[]): string {
  const escape = (text: string) => text.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
  const body = cues.map((cue) => `${formatTimestamp(cue.startMs, ".")} --> ${formatTimestamp(cue.endMs, ".")}\n${escape(blankLinesOut(cue.text))}\n`).join("\n");
  return `WEBVTT\n\n${body}`;
}

/** The subtitle layers of a timeline as cues, in time order. */
export function cuesOf(texts: readonly TextLayer[]): SubtitleCue[] {
  return texts
    .filter((text) => text.kind === "subtitle")
    .map((text) => ({ startMs: text.startMs, endMs: text.startMs + text.durationMs, text: text.text }))
    .sort((a, b) => a.startMs - b.startMs);
}

/**
 * Cues ready for video.subtitles_import: clamped to the timeline (24 h), text
 * cut to the maximum length, split into batches of at most MAX_IMPORT_ITEMS
 * and at most ~`maxBytes` of JSON each (the API takes 64 KiB of parameters).
 */
export interface ImportItem {
  textId: string;
  startMs: number;
  durationMs: number;
  text: string;
}

export function importBatches(cues: readonly SubtitleCue[], newId: () => string, maxBytes = 56 * 1024): ImportItem[][] {
  const batches: ImportItem[][] = [];
  let current: ImportItem[] = [];
  let bytes = 0;
  for (const cue of cues) {
    if (cue.startMs >= MAX_TIME_MS) continue;
    const item: ImportItem = {
      textId: newId(),
      startMs: cue.startMs,
      durationMs: Math.max(1, Math.min(cue.endMs, MAX_TIME_MS) - cue.startMs),
      text: cue.text.slice(0, MAX_TEXT_LENGTH),
    };
    const size = new TextEncoder().encode(JSON.stringify({ text_id: item.textId, start_ms: item.startMs, duration_ms: item.durationMs, text: item.text })).length + 1;
    if (current.length >= MAX_IMPORT_ITEMS || (current.length > 0 && bytes + size > maxBytes)) {
      batches.push(current);
      current = [];
      bytes = 0;
    }
    current.push(item);
    bytes += size;
  }
  if (current.length) batches.push(current);
  return batches;
}
