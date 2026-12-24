/**
 * HTTP security headers for every frontend response (next.config.ts).
 *
 * Dependency-free so the unit tests can import it directly.
 *
 * script-src keeps 'unsafe-inline': with Cache Components the pages are
 * prerendered, and Next.js inlines the hydration scripts. A nonce would force
 * every page to render dynamically. The policy still blocks third-party
 * scripts, plugins, framing and requests to any origin other than the app and
 * the configured backend.
 */
export interface SecurityHeaderOptions {
  /** Origin of the backend API (connect-src). */
  apiOrigin: string;
  /** Development server: React needs eval for debugging, and HMR uses WebSockets. */
  development: boolean;
}

/** Hosts the AI Model Manager downloads open models from. */
export const MODEL_HOSTS = ["https://huggingface.co", "https://*.hf.co"] as const;

export function contentSecurityPolicy({ apiOrigin, development }: SecurityHeaderOptions): string {
  const directives: Record<string, string[]> = {
    "default-src": ["'self'"],
    // 'wasm-unsafe-eval': the on-device AI engine (ONNX Runtime Web) compiles WebAssembly.
    "script-src": ["'self'", "'unsafe-inline'", "'wasm-unsafe-eval'", ...(development ? ["'unsafe-eval'"] : [])],
    "style-src": ["'self'", "'unsafe-inline'"],
    "img-src": ["'self'", "data:", "blob:"],
    "font-src": ["'self'"],
    // Open models are downloaded from Hugging Face (its files are served from *.hf.co).
    "connect-src": ["'self'", apiOrigin, ...MODEL_HOSTS, ...(development ? ["ws:", "wss:"] : [])],
    // <video>/<audio> elements play originals from signed API URLs (decoded on the device).
    "media-src": ["'self'", apiOrigin, "blob:"],
    "object-src": ["'none'"],
    "base-uri": ["'self'"],
    "form-action": ["'self'"],
    "frame-ancestors": ["'none'"],
  };
  return Object.entries(directives)
    .map(([name, values]) => `${name} ${values.join(" ")}`)
    .join("; ");
}

export function securityHeaders(options: SecurityHeaderOptions): { key: string; value: string }[] {
  return [
    { key: "Content-Security-Policy", value: contentSecurityPolicy(options) },
    { key: "X-Content-Type-Options", value: "nosniff" },
    { key: "X-Frame-Options", value: "DENY" },
    { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
    { key: "Permissions-Policy", value: "camera=(), microphone=(), geolocation=(), payment=(), usb=()" },
    { key: "Cross-Origin-Opener-Policy", value: "same-origin" },
  ];
}
