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
  delete_version: "This version no longer exists. The list has been refreshed.",
  restore_version: "This version no longer exists. The list has been refreshed.",
};

/** Messages of the audio studio codes (backend/app/services/projects_audio.py); they take precedence for audio actions. */
const audioMessages: Record<string, string> = {
  not_an_audio_project: "This project is not an audio project. Open it from Projects, or create an audio project.",
  media_not_found: "This recording is no longer in your media library. Choose another one.",
  media_not_audio: "This file is not an audio file. Choose a recording.",
  media_not_ready: "This recording is still being processed. Try again in a moment.",
  time_outside_media: "This time is outside the recording. Nothing was changed.",
  region_not_found: "This region no longer exists (it may have been removed on another device). The latest state has been loaded.",
  too_many_regions: "An audio project holds at most 500 regions. Remove a region first.",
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

  if (!isApiError(error)) return result("Something went wrong in the app. Reload the page and try again.");
  if (error.kind === "network") {
    return result("We could not reach the server. Check your connection and try again.", { code: "network_error" });
  }
  if (error.kind === "timeout") return result("The server took too long to respond. Try again.", { code: "timeout" });
  if (error.kind === "invalid_response") return result("The server sent an unexpected response. Try again later.");

  const { code } = error;
  if (isTokenRejection(error)) {
    return result("Your session has ended. Sign in again.", { code: "unauthorized", sessionEnded: true });
  }
  if (error.status === 404) {
    return result(notFoundMessages[action] ?? "This project does not exist or is no longer available.", {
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
        "This project was changed in another tab or on another device. The latest version has been loaded: check it and try again.",
        { code },
      );
    case "sequence_conflict":
      return result("The history changed in another tab or on another device. It has been reloaded: try again.", { code });
    case "project_in_trash":
      return result("This project is in the trash. Restore it to make changes.", { code });
    case "project_not_in_trash":
      return result("Only a project in the trash can be deleted permanently.", { code });
    case "nothing_to_undo":
      return result("There is nothing to undo.", { code });
    case "nothing_to_redo":
      return result("There is nothing to redo.", { code });
    case "not_a_photo_project":
      return result("This project is not a photo project. Open it from Projects, or create a photo project.", { code });
    case "media_not_found":
      if (action === "video_edit") return result("This video is no longer in your media library. Choose another one.", { code });
      return result("This image is no longer in your media library. Choose another one.", { code });
    case "media_not_an_image":
      return result("This file is not an image. Choose a photo.", { code });
    case "media_not_ready":
      if (action === "video_edit") return result("This video is still being processed. Try again in a moment.", { code });
      return result("This image is still being processed. Try again in a moment.", { code });
    case "not_a_video_project":
      return result("This project is not a video project. Open it from Projects, or create a video project.", { code });
    case "media_not_a_video":
      return result("This file is not a video. Choose a video.", { code });
    case "time_outside_media":
      return result("This point is outside the video. Nothing was changed.", { code });
    case "time_outside_clip":
      return result("The cut must fall inside the clip. Move the playhead into the clip and try again.", { code });
    case "clip_not_found":
      return result("This clip is no longer on the timeline (it may have been changed elsewhere). The timeline has been reloaded.", { code });
    case "clip_already_exists":
      return result("This clip was already added. The timeline has been reloaded.", { code });
    case "too_many_clips":
      return result("A timeline holds at most 500 clips. Remove a clip before adding another.", { code });
    case "audio_on_video_track":
      return result("A sound file goes on an audio track (A1 to A8). Nothing was changed.", { code });
    case "text_not_found":
      return result("This text is no longer on the timeline (it may have been changed elsewhere). The timeline has been reloaded.", { code });
    case "text_already_exists":
      return result("This text was already added. The timeline has been reloaded.", { code });
    case "too_many_texts":
      return result("A timeline holds at most 2000 texts and subtitles. Remove some before adding more.", { code });
    case "invalid_operation_parameters":
    case "unknown_operation_type":
      return result("The edit was refused by the server. Nothing was changed.", { code });
    case "invalid_cursor":
      return result("The list changed. Reload it to continue.", { code });
  }
  if (error.status === 422) {
    const fieldErrors = detailFieldErrors(error.details);
    return result(
      Object.keys(fieldErrors).length > 0 ? "Check the highlighted field." : "The request was not accepted. Check the values and try again.",
      { code: code ?? "validation_error", fieldErrors },
    );
  }
  if (error.status === 429) {
    return result(`Too many requests. ${waitAdvice(error)}`, { code: code ?? "too_many_requests", retryAfter: error.retryAfter });
  }
  if (error.status === 413) {
    return result(
      action === "create" || action === "rename" || action === "create_version"
        ? "This request is too large for the server. Use a shorter name and try again."
        : "This request is too large for the server. Nothing was changed.",
      { code: code ?? "request_too_large" },
    );
  }
  if (error.status !== undefined && error.status >= 500) {
    return result("The server ran into a problem. Try again in a moment.", { code });
  }
  return result("The request could not be completed. Try again.", { code });
}
