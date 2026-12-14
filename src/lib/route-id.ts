"use client";

import { useParams } from "next/navigation";
import { PLACEHOLDER_ID } from "./route-placeholder";

/** The value of a dynamic route segment, also on the static build. */
export function useRouteId(name: string): string {
  const value = useParams<Record<string, string>>()[name];
  if (value !== PLACEHOLDER_ID || typeof window === "undefined") return value;
  const segments = window.location.pathname.split("/").filter(Boolean);
  return decodeURIComponent(segments[segments.length - 1] ?? value);
}
