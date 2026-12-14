"use client";

import { Select } from "@/components/ui/select";
import type { FieldControlProps } from "@/components/ui/form-field";
import type { LibraryImages } from "../use-library-images";

/** Native select of the user's processable images (best picker on iPhone). */
export function MediaPicker({
  images,
  value,
  onChange,
  emptyLabel,
  control,
}: {
  images: LibraryImages;
  value: string | null;
  onChange: (mediaId: string | null) => void;
  emptyLabel: string;
  control: FieldControlProps;
}) {
  if (images.status === "loading") return <p className="text-sm text-fg-muted">Loading your images…</p>;
  if (images.status === "error") return <p className="text-sm text-danger">Your images could not be loaded.</p>;
  const known = images.items.some((item) => item.id === value);
  return (
    <Select {...control} value={value ?? ""} onChange={(event) => onChange(event.target.value || null)}>
      <option value="">{emptyLabel}</option>
      {value && !known && <option value={value}>Image not in the list ({value.slice(0, 8)}…)</option>}
      {images.items.map((item) => (
        <option key={item.id} value={item.id}>
          {item.filename}
          {item.width && item.height ? ` (${item.width} × ${item.height})` : ""}
        </option>
      ))}
    </Select>
  );
}
