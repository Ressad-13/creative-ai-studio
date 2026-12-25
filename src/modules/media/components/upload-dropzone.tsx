"use client";

import { useState, type DragEvent } from "react";
import { buttonClasses } from "@/components/ui/button";
import { cn } from "@/lib/cn";
import { ACCEPT_ATTRIBUTE } from "@/services/media/content-types";
import { Icon } from "@/components/ui/icon";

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
        "flex items-center gap-3 rounded-2xl border border-dashed px-4 py-3 text-left transition-colors sm:flex-col sm:py-8 sm:text-center",
        dragging ? "border-accent bg-accent-soft" : "border-line-strong bg-surface",
      )}
    >
      <span className="hidden size-11 shrink-0 items-center justify-center rounded-full bg-surface-raised text-fg sm:flex">
        <Icon name="upload" size={22} />
      </span>
      <p className="min-w-0 flex-1 text-sm text-fg sm:flex-none">
        <span className="hidden sm:inline">Dépose des fichiers ici, ou </span>
        <span className="sm:hidden">Ajoute des photos, vidéos ou sons.</span>
      </p>
      <label className={buttonClasses({ variant: "primary" }, "cursor-pointer focus-within:outline-2 focus-within:outline-offset-2 focus-within:outline-[var(--focus-ring)]")}>
        <Icon name="file" size={18} />
        Choisir des fichiers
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
      <p className="hidden max-w-md text-xs text-fg-subtle sm:block">
        JPEG, PNG, WebP, HEIC, TIFF, MP4, MOV, WebM, MP3, AAC, M4A, WAV, FLAC ou OGG. Les gros fichiers sont envoyés en plusieurs parties et reprennent après une coupure.
      </p>
    </div>
  );
}
