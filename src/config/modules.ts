import type { ModuleDefinition, ModuleGroup, ModuleStatus } from "@/types/module";

/**
 * Central registry of application modules.
 *
 * This is the single source of truth for navigation, the dashboard and module
 * routes. Statuses must reflect the real state of the codebase: Photo Studio is
 * "in_progress" (import, viewer, non-destructive edits with undo/redo; no export,
 * layers or AI tools yet); Audio Studio is "in_progress" (waveform, gain, fades,
 * trim, regions, preview playback; no export or effects); Video Studio is
 * "in_progress" (multitrack timeline, clip edits, browser preview; no export,
 * effects or transitions); the other creative
 * modules are "not_started" (Image Generation has a page, but no engine is
 * configured on any server, so nothing can be generated).
 * Capability lists describe planned scope (FEATURES.md), not working features.
 * roadmapPhase follows the 7-phase ROADMAP.md (revised 2026-12-06): 2 web
 * application, 5 photo/video/audio studios, 6 AI and advanced processing.
 */
export const modules = [
  {
    id: "photo-studio",
    name: "Photo Studio",
    summary: "Non-destructive professional image editing.",
    group: "create",
    icon: "photo",
    status: "in_progress",
    roadmapPhase: 5,
    plannedCapabilities: [
      "Crop, rotate, resize and transformations",
      "Exposure, white balance, curves and HSL",
      "Layers, masks and selections",
      "AI restoration, background and object removal",
      "Identity Lock for faces and protected regions",
    ],
  },
  {
    id: "video-studio",
    name: "Video Studio",
    summary: "Multitrack timeline editing and rendering.",
    group: "create",
    icon: "video",
    status: "in_progress",
    roadmapPhase: 5,
    plannedCapabilities: [
      "Multitrack video and audio timeline",
      "Trimming, splitting, transitions and keyframes",
      "Color correction and stabilization",
      "FFmpeg-based rendering to MP4, MOV and WebM",
    ],
  },
  {
    id: "audio-studio",
    name: "Audio Studio",
    summary: "Audio editing, processing and synchronization.",
    group: "create",
    icon: "audio",
    status: "in_progress",
    roadmapPhase: 5,
    plannedCapabilities: [
      "Waveform visualization and multitrack editing",
      "Equalizer, compression and limiter",
      "Noise reduction and voice enhancement",
      "BPM and beat detection",
    ],
  },
  {
    id: "color-grading",
    name: "Color Grading",
    summary: "Professional color correction and grading.",
    group: "create",
    icon: "color",
    status: "in_progress",
    roadmapPhase: 5,
    plannedCapabilities: [
      "Color wheels for shadows, midtones and highlights",
      "Built-in looks and .cube LUT import",
      "Histogram, waveform and vectorscope",
      "LUT looks on video clips",
    ],
  },
  {
    id: "image-generation",
    name: "AI Generation Studio",
    summary: "Text-to-image and image-to-image generation.",
    group: "generate",
    icon: "sparkles",
    status: "in_progress",
    roadmapPhase: 6,
    plannedCapabilities: [
      "Text-to-image and image-to-image",
      "Inpainting and outpainting",
      "Reference images and composition control",
      "Generation history and prompt management",
    ],
  },
  {
    id: "video-generation",
    name: "Video Generation",
    summary: "Text-to-video and image-to-video generation.",
    group: "generate",
    icon: "clapper",
    status: "blocked",
    blocker:
      "Generating video needs large AI models (several GB) on powerful graphics cards. They cannot run on a phone, and every hosted video model is a paid service. With the budget at zero, this module stays closed rather than showing fake results. It can open with your approval of a paid service, or when a free model small enough for a phone appears.",
    roadmapPhase: 6,
    plannedCapabilities: [
      "Text-to-video and image-to-video",
      "First and last frame controls",
      "Motion and style controls",
      "Video extension and enhancement",
    ],
  },
  {
    id: "ai-assistant",
    name: "AI Creative Director",
    summary: "Natural-language orchestration of real tools.",
    group: "generate",
    icon: "assistant",
    status: "in_progress",
    roadmapPhase: 6,
    plannedCapabilities: [
      "Instruction interpretation and media analysis",
      "Execution plans with parameter validation",
      "Approval for sensitive or costly actions",
      "Progress monitoring and operation history",
    ],
  },
  {
    id: "workflow-studio",
    name: "Workflow Studio",
    summary: "Node workflows that process images for real.",
    group: "generate",
    icon: "layers",
    status: "in_progress",
    roadmapPhase: 6,
    plannedCapabilities: [
      "Visual node editor with typed ports and validation",
      "Resize, crop, rotate, format, adjustments and watermark on images",
      "Runs with per-step status, journal, cancellation and resumption",
      "Automation on media import",
    ],
  },
  {
    id: "media-library",
    name: "Media Library",
    summary: "Import, organize and search media.",
    group: "manage",
    icon: "library",
    status: "in_progress",
    roadmapPhase: 2,
    plannedCapabilities: [
      "Media import with validation",
      "Metadata, thumbnails and previews",
      "Folders, tags and search",
    ],
  },
  {
    id: "project-management",
    name: "Projects",
    summary: "Create, save and reopen projects.",
    group: "manage",
    icon: "projects",
    status: "in_progress",
    roadmapPhase: 2,
    plannedCapabilities: [
      "Project creation, duplication and deletion",
      "Automatic saving and version history",
      "Recent projects and thumbnails",
    ],
  },
  {
    id: "export-center",
    name: "Export Center",
    summary: "Rendering queues and export presets.",
    group: "manage",
    icon: "export",
    status: "in_progress",
    roadmapPhase: 5,
    plannedCapabilities: [
      "Image, video and audio export presets, plus your own",
      "Resolution, frame rate, bitrate, sample rate and bit depth",
      "Render queue with progress and cancellation",
      "Download or save results to the media library",
    ],
  },
  {
    id: "model-manager",
    name: "AI Model Manager",
    summary: "Model registry, licenses and hardware checks.",
    group: "system",
    icon: "chip",
    status: "in_progress",
    roadmapPhase: 6,
    plannedCapabilities: [
      "Free open models with their licences",
      "Download, offline use and removal on the device",
      "WebGPU, WebAssembly and storage checks",
      "Background removal, ×2 upscaling and automatic subtitles",
    ],
  },
] as const satisfies readonly ModuleDefinition[];

/** True when the module has a working engine (it is not "not started" or "blocked"). */
export function moduleWorks(module: Pick<ModuleDefinition, "status">): boolean {
  return module.status !== "not_started" && module.status !== "blocked";
}

export type ModuleId = (typeof modules)[number]["id"];

export function getModule(id: string): ModuleDefinition | undefined {
  return modules.find((module) => module.id === id);
}

export const moduleGroupLabels: Record<ModuleGroup, string> = {
  workspace: "Workspace",
  create: "Create",
  generate: "Generate",
  manage: "Manage",
  system: "System",
};

export const moduleStatusLabels: Record<ModuleStatus, string> = {
  not_started: "Not started",
  in_progress: "In progress",
  implemented: "Implemented",
  testing: "Testing",
  completed: "Available",
  blocked: "Blocked",
};
