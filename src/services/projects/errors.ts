import { isApiError } from "@/services/api/client";
import { isTokenRejection } from "@/services/auth/session-manager";
import { waitAdvice } from "@/services/api/rate-limit";

/**
 * Turns projects API failures into clear, user-facing messages.
 * Raw server errors (5xx bodies, stack traces) are never shown.
 */
export type ProjectAction =
  | "list"
  | "create"
  | "load"
  | "rename"
  | "duplicate"
  | "trash"
  | "restore"
  | "delete"
  | "history"
  | "undo"
  | "redo"
  | "versions"
  | "create_version"
  | "restore_version"
  | "delete_version"
  | "photo_state"
  | "photo_edit"
  | "audio_state"
  | "audio_edit"
  | "video_state"
  | "video_edit";

export interface ProjectError {
  message: string;
  /** Field-level messages keyed by the API field name (e.g. "name"). */
  fieldErrors: Record<string, string>;
  code?: string;
  /** True when the project (or version) no longer exists for this user. */
  notFound: boolean;
  /** True when the session ended: the caller should send the user to sign-in. */
  sessionEnded: boolean;
  /** Seconds to wait before trying again (429 with Retry-After), when known. */
  retryAfter?: number;
}

const notFoundMessages: Partial<Record<ProjectAction, string>> = {
  delete_version: "Cette version n'existe plus. La liste a été actualisée.",
  restore_version: "Cette version n'existe plus. La liste a été actualisée.",
};

/** Messages of the audio studio codes (backend/app/services/projects_audio.py); they take precedence for audio actions. */
const audioMessages: Record<string, string> = {
  not_an_audio_project: "Ce projet n'est pas un projet audio. Ouvre-le depuis Projets, ou crée un projet audio.",
  media_not_found: "Cet enregistrement n'est plus dans ta bibliothèque. Choisis-en un autre.",
  media_not_audio: "Ce fichier n'est pas un son. Choisis un enregistrement.",
  media_not_ready: "Cet enregistrement est encore en traitement. Réessaie dans un instant.",
  time_outside_media: "Ce moment est en dehors de l'enregistrement. Rien n'a été modifié.",
  region_not_found: "Cette région n'existe plus (elle a peut-être été retirée sur un autre appareil). Le dernier état a été chargé.",
  too_many_regions: "Un projet audio contient au maximum 500 régions. Retire d'abord une région.",
};

function detailFieldErrors(details: { location: (string | number)[]; message: string }[]): Record<string, string> {
  const errors: Record<string, string> = {};
  for (const detail of details) {
    const field = detail.location.filter((part) => typeof part === "string" && part !== "body").at(-1);
    if (typeof field === "string" && !errors[field]) errors[field] = detail.message;
  }
  return errors;
}

export function describeProjectError(error: unknown, action: ProjectAction): ProjectError {
  const result = (message: string, extra: Partial<ProjectError> = {}): ProjectError => ({
    message,
    fieldErrors: {},
    notFound: false,
    sessionEnded: false,
    ...extra,
  });

  if (!isApiError(error)) return result("Un problème est survenu dans l'app. Recharge la page et réessaie.");
  if (error.kind === "network") {
    return result("Impossible de joindre le serveur. Vérifie ta connexion et réessaie.", { code: "network_error" });
  }
  if (error.kind === "timeout") return result("Le serveur a mis trop de temps à répondre. Réessaie.", { code: "timeout" });
  if (error.kind === "invalid_response") return result("Le serveur a envoyé une réponse inattendue. Réessaie plus tard.");

  const { code } = error;
  if (isTokenRejection(error)) {
    return result("Ta session est terminée. Reconnecte-toi.", { code: "unauthorized", sessionEnded: true });
  }
  if (error.status === 404) {
    return result(notFoundMessages[action] ?? "Ce projet n'existe pas ou n'est plus disponible.", {
      code: code ?? "not_found",
      notFound: true,
    });
  }
  if (action === "audio_state" || action === "audio_edit") {
    const audio = audioMessages[code ?? ""];
    if (audio) return result(audio, { code });
  }
  switch (code) {
    case "version_conflict":
      return result(
        "Ce projet a été modifié dans un autre onglet ou sur un autre appareil. La dernière version a été chargée : vérifie-la et réessaie.",
        { code },
      );
    case "sequence_conflict":
      return result("L'historique a changé dans un autre onglet ou sur un autre appareil. Il a été rechargé : réessaie.", { code });
    case "project_in_trash":
      return result("Ce projet est dans la corbeille. Restaure-le pour le modifier.", { code });
    case "project_not_in_trash":
      return result("Seul un projet dans la corbeille peut être supprimé définitivement.", { code });
    case "nothing_to_undo":
      return result("Il n'y a rien à annuler.", { code });
    case "nothing_to_redo":
      return result("Il n'y a rien à rétablir.", { code });
    case "not_a_photo_project":
      return result("Ce projet n'est pas un projet photo. Ouvre-le depuis Projets, ou crée un projet photo.", { code });
    case "media_not_found":
      if (action === "video_edit") return result("Cette vidéo n'est plus dans ta bibliothèque. Choisis-en une autre.", { code });
      return result("Cette image n'est plus dans ta bibliothèque. Choisis-en une autre.", { code });
    case "media_not_an_image":
      return result("Ce fichier n'est pas une image. Choisis une photo.", { code });
    case "media_not_ready":
      if (action === "video_edit") return result("Cette vidéo est encore en traitement. Réessaie dans un instant.", { code });
      return result("Cette image est encore en traitement. Réessaie dans un instant.", { code });
    case "not_a_video_project":
      return result("Ce projet n'est pas un projet vidéo. Ouvre-le depuis Projets, ou crée un projet vidéo.", { code });
    case "media_not_a_video":
      return result("Ce fichier n'est pas une vidéo. Choisis une vidéo.", { code });
    case "time_outside_media":
      return result("Ce point est en dehors de la vidéo. Rien n'a été modifié.", { code });
    case "time_outside_clip":
      return result("La coupe doit tomber dans le clip. Place la tête de lecture dans le clip et réessaie.", { code });
    case "clip_not_found":
      return result("Ce clip n'est plus sur la timeline (il a peut-être été modifié ailleurs). La timeline a été rechargée.", { code });
    case "clip_already_exists":
      return result("Ce clip a déjà été ajouté. La timeline a été rechargée.", { code });
    case "too_many_clips":
      return result("Une timeline contient au maximum 500 clips. Retire un clip avant d'en ajouter un autre.", { code });
    case "audio_on_video_track":
      return result("Un son va sur une piste audio (A1 à A8). Rien n'a été modifié.", { code });
    case "text_not_found":
      return result("Ce texte n'est plus sur la timeline (il a peut-être été modifié ailleurs). La timeline a été rechargée.", { code });
    case "text_already_exists":
      return result("Ce texte a déjà été ajouté. La timeline a été rechargée.", { code });
    case "too_many_texts":
      return result("Une timeline contient au maximum 2000 textes et sous-titres. Retires-en avant d'en ajouter.", { code });
    case "invalid_operation_parameters":
    case "unknown_operation_type":
      return result("La modification a été refusée par le serveur. Rien n'a été modifié.", { code });
    case "invalid_cursor":
      return result("La liste a changé. Recharge-la pour continuer.", { code });
  }
  if (error.status === 422) {
    const fieldErrors = detailFieldErrors(error.details);
    return result(
      Object.keys(fieldErrors).length > 0 ? "Vérifie le champ signalé." : "La demande n'a pas été acceptée. Vérifie les valeurs et réessaie.",
      { code: code ?? "validation_error", fieldErrors },
    );
  }
  if (error.status === 429) {
    return result(`Trop de demandes. ${waitAdvice(error)}`, { code: code ?? "too_many_requests", retryAfter: error.retryAfter });
  }
  if (error.status === 413) {
    return result(
      action === "create" || action === "rename" || action === "create_version"
        ? "Cette demande est trop grosse pour le serveur. Utilise un nom plus court et réessaie."
        : "Cette demande est trop grosse pour le serveur. Rien n'a été modifié.",
      { code: code ?? "request_too_large" },
    );
  }
  if (error.status !== undefined && error.status >= 500) {
    return result("Le serveur a rencontré un problème. Réessaie dans un instant.", { code });
  }
  return result("La demande n'a pas pu aboutir. Réessaie.", { code });
}
