import type { Metadata } from "next";
import { Suspense } from "react";
import { PageSkeleton } from "@/components/feedback/page-skeleton";
import { PhotoEditorView } from "@/modules/photo-studio/components/photo-editor-view";

export const metadata: Metadata = { title: "Photo editor" };

/**
 * Project ids are only known at request time and the data is private to the
 * signed-in user: a client view reads the id (useParams) inside <Suspense>,
 * so the static shell is prerendered.
 */
export default function PhotoEditorPage() {
  return (
    <Suspense fallback={<PageSkeleton />}>
      <PhotoEditorView />
    </Suspense>
  );
}
