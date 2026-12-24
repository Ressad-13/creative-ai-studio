import { adjustTool } from "./adjust-tool";
import { cropTool } from "./crop-tool";
import { curvesTool } from "./curves-tool";
import { gradeTool } from "./grade-tool";
import { layersTool } from "./layers-tool";
import { mixerTool } from "./mixer-tool";
import { transformTool } from "./transform-tool";
import type { PhotoTool } from "./types";

/**
 * The tools of the editor, in tab order. Only working tools are listed: a
 * future tool (curves, HSL, masks, healing, AI tools) is added here when its
 * operation is accepted by the backend and its RenderStep exists, never as a
 * placeholder.
 */
export const photoTools: readonly PhotoTool[] = [adjustTool, curvesTool, mixerTool, gradeTool, layersTool, cropTool, transformTool];

export function findPhotoTool(id: string): PhotoTool {
  return photoTools.find((tool) => tool.id === id) ?? photoTools[0];
}
