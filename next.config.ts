import type { NextConfig } from "next";
import { PHASE_DEVELOPMENT_SERVER, PHASE_PRODUCTION_BUILD } from "next/constants";
import { DEVELOPMENT_API_URL, apiOrigin, resolveApiBaseUrl } from "./src/config/api-url";
import { securityHeaders } from "./src/config/security-headers";

export default function config(phase: string): NextConfig {
  // Fails a production build when NEXT_PUBLIC_API_URL is missing or invalid.
  // Other phases (e.g. `next start`) only need a value for the header
  // definitions, which are already compiled into the build output.
  const apiBaseUrl = resolveApiBaseUrl(
    process.env.NEXT_PUBLIC_API_URL,
    phase === PHASE_PRODUCTION_BUILD ? undefined : DEVELOPMENT_API_URL,
  );
  const headers = securityHeaders({
    apiOrigin: apiOrigin(apiBaseUrl),
    development: phase === PHASE_DEVELOPMENT_SERVER,
  });

  // GitHub Pages build (scripts/build-pages.mjs): static files only, served
  // under the repository path; the API runs on the device (local-runtime/).
  if (process.env.CAS_STATIC_EXPORT === "1") {
    return {
      output: "export",
      basePath: process.env.NEXT_PUBLIC_BASE_PATH || undefined,
      trailingSlash: true,
      images: { unoptimized: true },
      poweredByHeader: false,
      turbopack: { rules: { "*.css": { loaders: ["@tailwindcss/turbopack"], as: "*.css" } } },
    };
  }

  return {
    // No floating development badge: it covers the editors' bottom tool bars in development.
    devIndicators: false,
    cacheComponents: true,
    partialPrefetching: true,
    // Do not advertise the framework (X-Powered-By: Next.js).
    poweredByHeader: false,
    async headers() {
      return [{ source: "/:path*", headers }];
    },
    turbopack: {
      rules: {
        "*.css": {
          loaders: ["@tailwindcss/turbopack"],
          as: "*.css",
        },
      },
    },
  };
}
