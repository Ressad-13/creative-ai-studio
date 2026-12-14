import type { MetadataRoute } from "next";
import { webManifest } from "@/config/web-manifest";

/** /manifest.webmanifest (src/config/web-manifest.ts). */
export default function manifest(): MetadataRoute.Manifest {
  return webManifest(process.env.NEXT_PUBLIC_BASE_PATH ?? "");
}
