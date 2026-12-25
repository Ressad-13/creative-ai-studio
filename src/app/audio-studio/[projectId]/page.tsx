import type { Metadata } from "next";
import { Suspense } from "react";
import { PageSkeleton } from "@/components/feedback/page-skeleton";
import { RouteIdGate } from "@/components/feedback/route-id-gate";
import { PLACEHOLDER_ID } from "@/lib/route-placeholder";
import { AudioEditorView } from "@/modules/audio-studio/components/audio-editor-view";

export const metadata: Metadata = { title: "Éditeur audio" };

/** One prerendered page serves every project on the static build (src/lib/route-id.ts). */
export function generateStaticParams() {
  return [{ projectId: PLACEHOLDER_ID }];
}

/**
 * Project ids are only known at request time and the data is private to the
 * signed-in user: a client view reads the id (useParams) inside <Suspense>,
 * so the static shell is prerendered.
 */
export default function AudioEditorPage() {
  return (
    <Suspense fallback={<PageSkeleton />}>
      <RouteIdGate fallback={<PageSkeleton />}>
        <AudioEditorView />
      </RouteIdGate>
    </Suspense>
  );
}
