import { NextResponse, type NextRequest } from "next/server";
import { modules } from "@/config/modules";

/**
 * Unknown module slugs must answer with a real HTTP 404.
 *
 * `/[module]` reads its param inside <Suspense> (instant navigations), so the
 * prerendered shell is sent with a 200 before the page can call notFound().
 * Next.js recommends checking the slug here instead, before streaming starts
 * (docs: file-conventions/loading, "Status codes"). The check only compares the
 * path with the static module registry: no I/O.
 */
const moduleIds = new Set<string>(modules.map((module) => module.id));
/** Single-segment pages that are not modules (app/design: design system showcase; app/offline: PWA offline page; app/tools: tools hub). */
const staticPages = new Set<string>(["design", "offline", "tools"]);

export function proxy(request: NextRequest) {
  const segment = /^\/([^/]+)$/.exec(request.nextUrl.pathname)?.[1];
  if (segment === undefined || moduleIds.has(segment) || staticPages.has(segment)) return NextResponse.next();
  // A two-segment path matches no route, so Next.js renders app/not-found.tsx
  // with status 404 (in development and production alike).
  return NextResponse.rewrite(new URL("/_unknown/404", request.url));
}

export const config = {
  // Only single-segment page paths: never framework assets or files with an extension.
  matcher: ["/((?!_next/|.*\\.).+)"],
};
