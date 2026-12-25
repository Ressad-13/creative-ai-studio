import type { PillTone } from "@/components/ui/pill";
import type { UploadPhase } from "@/services/media/upload";
import type { MediaStatus } from "@/types/media";

export const mediaStatusLabels: Record<MediaStatus, string> = {
  pending_upload: "Envoi",
  processing: "En traitement",
  ready: "Prêt",
  failed: "Échec",
};

export const mediaStatusTones: Record<MediaStatus, PillTone> = {
  pending_upload: "warning",
  processing: "info",
  ready: "success",
  failed: "danger",
};

export const uploadPhaseLabels: Record<UploadPhase, string> = {
  queued: "En attente",
  hashing: "Préparation (somme de contrôle)",
  creating: "Démarrage",
  uploading: "Envoi",
  paused: "En pause",
  retrying: "Connexion perdue, nouvel essai",
  completing: "Vérification",
  processing: "Création de la miniature",
  done: "Terminé",
  failed: "Échec",
  cancelled: "Annulé",
};

export type StatusFilter = "all" | MediaStatus;

export const statusFilters: { value: StatusFilter; label: string }[] = [
  { value: "all", label: "Tout" },
  { value: "ready", label: "Prêt" },
  { value: "processing", label: "En traitement" },
  { value: "pending_upload", label: "Incomplet" },
  { value: "failed", label: "Échec" },
];
