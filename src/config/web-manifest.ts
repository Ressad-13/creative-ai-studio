import type { MetadataRoute } from "next";
import { THEME_CANVAS } from "@/lib/theme";
import { appConfig } from "./app";

/**
 * Web app manifest: makes the web app installable on iPhone (Share › Add to
 * Home Screen) and Android/desktop, opening full screen without the browser
 * bars. Served by src/app/manifest.ts, or written by scripts/build-pages.mjs
 * for the static build (under the repository path of GitHub Pages).
 */
export function webManifest(basePath = ""): MetadataRoute.Manifest {
  return {
    id: `${basePath}/`,
    name: appConfig.name,
    short_name: "Creative AI",
    description: appConfig.description,
    start_url: `${basePath}/`,
    scope: `${basePath}/`,
    display: "standalone",
    orientation: "any",
    background_color: THEME_CANVAS.dark,
    theme_color: THEME_CANVAS.dark,
    categories: ["photo", "productivity", "graphics"],
    icons: [
      { src: `${basePath}/icons/icon-192.png`, sizes: "192x192", type: "image/png", purpose: "any" },
      { src: `${basePath}/icons/icon-512.png`, sizes: "512x512", type: "image/png", purpose: "any" },
      { src: `${basePath}/icons/maskable-512.png`, sizes: "512x512", type: "image/png", purpose: "maskable" },
    ],
    shortcuts: [
      { name: "Photo Studio", url: `${basePath}/photo-studio/` },
      { name: "Video Studio", url: `${basePath}/video-studio/` },
      { name: "Audio Studio", url: `${basePath}/audio-studio/` },
      { name: "Media Library", url: `${basePath}/media-library/` },
    ],
  };
}
