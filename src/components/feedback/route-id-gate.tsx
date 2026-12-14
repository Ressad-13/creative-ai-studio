"use client";

import type { ReactNode } from "react";
import { useParams } from "next/navigation";
import { useHydrated } from "@/hooks/use-hydrated";
import { PLACEHOLDER_ID } from "@/lib/route-placeholder";

/**
 * On the static build the HTML is the same for every project: wait until the
 * page runs in the browser, where the real id is known, before mounting the view.
 */
export function RouteIdGate({ fallback, children }: { fallback: ReactNode; children: ReactNode }) {
  const params = useParams<Record<string, string>>();
  const hydrated = useHydrated();
  if (!hydrated && Object.values(params).includes(PLACEHOLDER_ID)) return fallback;
  return children;
}
