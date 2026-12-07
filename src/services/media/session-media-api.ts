import type { SessionManager } from "@/services/auth/session-manager";
import { createMediaApi, type MediaApi } from "./media-api";

/** Media API bound to a session (bearer token, one refresh on 401). */
export function mediaApiFor(manager: SessionManager): MediaApi {
  return createMediaApi((path, options) => manager.authorizedRequest(path, options));
}
