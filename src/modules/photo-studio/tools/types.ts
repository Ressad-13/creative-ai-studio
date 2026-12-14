import type { ComponentType } from "react";
import type { PhotoIconName } from "../components/photo-icons";
import type { PhotoOperationInput } from "../model/operations";
import type { PhotoEditState } from "../model/state";

/**
 * Contract between the editor shell and its tools. A tool reads the shown
 * state and changes it only through preview (live, local) and commit (sent
 * to the backend as photo.* operations). The shell never knows what a tool
 * does: adding a tool (curves, HSL, masks, healing...) is one entry in
 * registry.ts, plus a RenderStep (model/render.ts) and an operation
 * definition (model/operations.ts) once the backend accepts its type.
 */
export interface PhotoToolProps {
  state: PhotoEditState;
  /** Size of the decoded original in pixels, null until it is decoded. */
  source: { width: number; height: number } | null;
  /** True when edits are not possible (loading, read-only project, history action running). */
  disabled: boolean;
  preview: (state: PhotoEditState) => void;
  /** Commits `state`, or the current preview when omitted. */
  commit: (state?: PhotoEditState) => void;
  cancelPreview: () => void;
  /** Sends explicit operations (layers, masks, strokes), in order. */
  commitOperations: (operations: PhotoOperationInput[]) => void;
  /** UI state shared by a tool's panel and overlay (kept while the editor is open). */
  toolUi: Record<string, unknown>;
  setToolUi: (patch: Record<string, unknown>) => void;
}

export interface PhotoToolOverlayProps extends PhotoToolProps {
  /** Size of the displayed image box in CSS pixels. */
  frame: { width: number; height: number };
}

export interface PhotoTool {
  id: string;
  label: string;
  icon: PhotoIconName;
  /** What the viewer shows while the tool is open: the result, or the whole photo for cropping. */
  viewer: "result" | "crop";
  Panel: ComponentType<PhotoToolProps>;
  /** Drawn over the image in the viewer (e.g. the crop frame). */
  Overlay?: ComponentType<PhotoToolOverlayProps>;
  /** Layer whose mask the viewer shows in red while the tool is open, if any. */
  maskOverlay?: (props: PhotoToolProps) => string | null;
}
