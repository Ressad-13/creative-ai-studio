"use client";

import { useState, type DragEvent } from "react";
import { buttonClasses } from "@/components/ui/button";
import { cn } from "@/lib/cn";
import { ACCEPT_ATTRIBUTE } from "@/services/media/content-types";
import { MediaIcon } from "./media-icons";

/**
 * File picker (multiple files, allowlisted types) and drop zone. Dropping is
 * a convenience for pointer devices; the button works everywhere (touch,
 * keyboard, screen readers). The server still checks every type and size.
 */
export function UploadDropzone({ onFiles }: { onFiles: (files: File[]) => void }) {
  const [dragging, setDragging] = useState(false);

  const accept = (list: FileList | null) => {
    const files = list ? Array.from(list) : [];
    if (files.length > 0) onFiles(files);
  };

  const onDragOver = (event: DragEvent) => {
    if (!event.dataTransfer.types.includes("Files")) return;
    event.preventDefault();
    event.dataTransfer.dropEffect = "copy";
    setDragging(true);
  };

  const onDrop = (event: DragEvent) => {
    event.preventDefault();
    setDragging(false);
    accept(event.dataTransfer.files);
  };

  return (
    <div
      data-testid="upload-dropzone"
      onDragOver={onDragOver}
      onDragEnter={onDragOver}
      onDragLeave={(event) => {
        if (!event.currentTarget.contains(event.relatedTarget as Node | null)) setDragging(false);
      }}
      onDrop={onDrop}
      className={cn(
        "flex flex-col items-center gap-3 rounded-lg border border-dashed px-4 py-8 text-center transition-colors",
        dragging ? "border-accent bg-accent-soft" : "border-line-strong bg-surface",
      )}
    >
      <span className="flex size-11 items-center justify-center rounded-full bg-surface-raised text-accent">
        <MediaIcon name="upload" size={22} />
      </span>
      <p className="text-sm text-fg">
        <span className="hidden sm:inline">Drop files here, or </span>
        <span className="sm:hidden">Add photos, videos or audio files.</span>
      </p>
      <label className={buttonClasses({ variant: "primary" }, "cursor-pointer focus-within:outline-2 focus-within:outline-offset-2 focus-within:outline-[var(--focus-ring)]")}>
        <MediaIcon name="file" size={18} />
        Choose files
        <input
          type="file"
          multiple
          accept={ACCEPT_ATTRIBUTE}
          className="sr-only"
          onChange={(event) => {
            accept(event.currentTarget.files);
            event.currentTarget.value = ""; // The same file can be chosen again.
          }}
        />
      </label>
      <p className="max-w-md text-xs text-fg-subtle">
        JPEG, PNG, WebP, HEIC, TIFF, MP4, MOV, WebM, MP3, AAC, M4A, WAV, FLAC or OGG. Large files are sent in parts and
        resume after a lost connection.
      </p>
    </div>
  );
}
