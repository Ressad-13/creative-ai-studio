import type { MetadataRoute } from "next";
import { appConfig } from "@/config/app";
import { THEME_CANVAS } from "@/lib/theme";

/**
 * Web app manifest (served at /manifest.webmanifest): makes the web app
 * installable on iPhone (Share › Add to Home Screen) and Android/desktop,
 * opening full screen without the browser bars.
 */
export default function manifest(): MetadataRoute.Manifest {
  return {
    id: "/",
    name: appConfig.name,
    short_name: "Creative AI",
    description: appConfig.description,
    start_url: "/",
    scope: "/",
    display: "standalone",
    orientation: "any",
    background_color: THEME_CANVAS.dark,
    theme_color: THEME_CANVAS.dark,
    categories: ["photo", "productivity", "graphics"],
    icons: [
      { src: "/icons/icon-192.png", sizes: "192x192", type: "image/png", purpose: "any" },
      { src: "/icons/icon-512.png", sizes: "512x512", type: "image/png", purpose: "any" },
      { src: "/icons/maskable-512.png", sizes: "512x512", type: "image/png", purpose: "maskable" },
    ],
    shortcuts: [
      { name: "Photo Studio", url: "/photo-studio" },
      { name: "Video Studio", url: "/video-studio" },
      { name: "Audio Studio", url: "/audio-studio" },
      { name: "Media Library", url: "/media-library" },
    ],
  };
}
