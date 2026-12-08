import type { Metadata } from "next";
import { Suspense } from "react";
import { PageSkeleton } from "@/components/feedback/page-skeleton";
import { AudioEditorView } from "@/modules/audio-studio/components/audio-editor-view";

export const metadata: Metadata = { title: "Audio editor" };

/**
 * Project ids are only known at request time and the data is private to the
 * signed-in user: a client view reads the id (useParams) inside <Suspense>,
 * so the static shell is prerendered.
 */
export default function AudioEditorPage() {
  return (
    <Suspense fallback={<PageSkeleton />}>
      <AudioEditorView />
    </Suspense>
  );
}
