"use client";

import { useEffect, useRef, useState } from "react";
import { Alert } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import type { Media } from "@/types/media";
import { decodeAudio, peaksOf } from "../../audio-engine";
import { formatTime } from "../../model/operations";
import { rememberRecording } from "../../use-recordings";
import { wavFile } from "../../use-save-audio";
import { AudioIcon } from "../audio-icons";
import { channelsOf } from "../clean-panel";

/** Longest take (the decoded take is kept in memory before it is saved). */
export const MAX_TAKE_MS = 30 * 60 * 1000;

export function recorderSupported(): boolean {
  return typeof window !== "undefined" && typeof window.MediaRecorder === "function" && Boolean(navigator.mediaDevices?.getUserMedia);
}

interface MicRecorderProps {
  disabled: boolean;
  saveFile: (file: File) => Promise<Media>;
  /** The take was saved as a media: `lengthMs` is its length as the server counts it. */
  onSaved: (media: Media, lengthMs: number) => void;
}

type Phase = { kind: "idle" } | { kind: "asking" } | { kind: "recording"; since: number } | { kind: "saving" } | { kind: "error"; message: string };

/**
 * Records the microphone (getUserMedia + MediaRecorder), decodes the take in
 * the browser, encodes it to WAV and saves it as a new media, then adds it to
 * the mix as a clip. Nothing is recorded before the person presses Record, and
 * the microphone is released when the take stops.
 */
export function MicRecorder({ disabled, saveFile, onSaved }: MicRecorderProps) {
  const [phase, setPhase] = useState<Phase>({ kind: "idle" });
  const [elapsed, setElapsed] = useState(0);
  const recorder = useRef<MediaRecorder | null>(null);
  const stream = useRef<MediaStream | null>(null);
  const chunks = useRef<Blob[]>([]);

  const release = () => {
    stream.current?.getTracks().forEach((track) => track.stop());
    stream.current = null;
  };
  useEffect(
    () => () => {
      if (recorder.current?.state === "recording") recorder.current.stop();
      stream.current?.getTracks().forEach((track) => track.stop());
    },
    [],
  );

  useEffect(() => {
    if (phase.kind !== "recording") return;
    const timer = setInterval(() => {
      const value = Date.now() - phase.since;
      setElapsed(value);
      if (value >= MAX_TAKE_MS && recorder.current?.state === "recording") recorder.current.stop();
    }, 200);
    return () => clearInterval(timer);
  }, [phase]);

  const finish = async (type: string) => {
    setPhase({ kind: "saving" });
    try {
      const blob = new Blob(chunks.current, { type });
      chunks.current = [];
      const buffer = await decodeAudio(await blob.arrayBuffer());
      const name = `take-${new Date().toISOString().slice(0, 19).replace(/[:T]/g, "-")}.wav`;
      const media = await saveFile(wavFile(channelsOf(buffer), buffer.sampleRate, name));
      rememberRecording(media.id, buffer, await peaksOf(buffer));
      // The server counts whole milliseconds of the WAV (rounded down).
      onSaved(media, Math.floor((buffer.length * 1000) / buffer.sampleRate));
      setPhase({ kind: "idle" });
    } catch (error) {
      setPhase({ kind: "error", message: error instanceof Error && error.message ? error.message : "La prise n'a pas pu être décodée ou enregistrée." });
    }
  };

  const start = async () => {
    setPhase({ kind: "asking" });
    try {
      const media = await navigator.mediaDevices.getUserMedia({ audio: true });
      stream.current = media;
      const next = new MediaRecorder(media);
      chunks.current = [];
      next.ondataavailable = (event) => {
        if (event.data.size > 0) chunks.current.push(event.data);
      };
      next.onstop = () => {
        release();
        void finish(next.mimeType || "audio/webm");
      };
      next.start(1000);
      recorder.current = next;
      setElapsed(0);
      setPhase({ kind: "recording", since: Date.now() });
    } catch (error) {
      release();
      const denied = error instanceof DOMException && (error.name === "NotAllowedError" || error.name === "SecurityError");
      setPhase({
        kind: "error",
        message: denied ? "Le micro n'est pas autorisé pour cette page. Autorise-le dans les réglages du navigateur et réessaie." : "Aucun micro n'a pu être ouvert.",
      });
    }
  };

  if (!recorderSupported()) {
    return <p className="text-xs text-fg-subtle">L&apos;enregistrement au micro n&apos;est pas disponible dans ce navigateur.</p>;
  }
  const recording = phase.kind === "recording";
  return (
    <div className="flex flex-col gap-2">
      <div className="flex flex-wrap items-center gap-2">
        <Button
          variant={recording ? "danger" : "secondary"}
          disabled={disabled || phase.kind === "asking" || phase.kind === "saving"}
          loading={phase.kind === "saving"}
          aria-pressed={recording}
          onClick={() => (recording ? recorder.current?.stop() : void start())}
        >
          <AudioIcon name={recording ? "stop" : "mic"} size={18} />
          {recording ? "Arrêter l'enregistrement" : phase.kind === "saving" ? "Enregistrement de la prise…" : "Enregistrer au micro"}
        </Button>
        {recording && (
          <span role="status" className="font-mono text-sm text-fg tabular-nums" data-testid="take-elapsed">
            <span className="sr-only">Enregistrement </span>
            {formatTime(elapsed, 1)}
          </span>
        )}
      </div>
      {phase.kind === "error" && (
        <Alert tone="warning" title="Enregistrement">
          {phase.message}
        </Alert>
      )}
    </div>
  );
}
