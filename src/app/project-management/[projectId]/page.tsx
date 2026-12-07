import type { Metadata } from "next";
import { Suspense } from "react";
import { PageSkeleton } from "@/components/feedback/page-skeleton";
import { ProjectDetailView } from "@/modules/projects/components/project-detail-view";

export const metadata: Metadata = { title: "Project" };

/**
 * Project ids are only known at request time and the data is private to the
 * signed-in user: the page is a client view that reads the id (useParams)
 * inside <Suspense>, so the static shell is prerendered.
 */
export default function ProjectPage() {
  return (
    <Suspense fallback={<PageSkeleton />}>
      <ProjectDetailView />
    </Suspense>
  );
}
