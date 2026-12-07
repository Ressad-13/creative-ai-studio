import type { PillTone } from "@/components/ui/pill";
import type { UploadPhase } from "@/services/media/upload";
import type { MediaStatus } from "@/types/media";

export const mediaStatusLabels: Record<MediaStatus, string> = {
  pending_upload: "Uploading",
  processing: "Processing",
  ready: "Ready",
  failed: "Failed",
};

export const mediaStatusTones: Record<MediaStatus, PillTone> = {
  pending_upload: "warning",
  processing: "info",
  ready: "success",
  failed: "danger",
};

export const uploadPhaseLabels: Record<UploadPhase, string> = {
  queued: "Waiting",
  hashing: "Preparing (checksum)",
  creating: "Starting",
  uploading: "Uploading",
  paused: "Paused",
  retrying: "Connection lost, retrying",
  completing: "Verifying",
  processing: "Making thumbnail",
  done: "Done",
  failed: "Failed",
  cancelled: "Cancelled",
};

export type StatusFilter = "all" | MediaStatus;

export const statusFilters: { value: StatusFilter; label: string }[] = [
  { value: "all", label: "All" },
  { value: "ready", label: "Ready" },
  { value: "processing", label: "Processing" },
  { value: "pending_upload", label: "Incomplete" },
  { value: "failed", label: "Failed" },
];
