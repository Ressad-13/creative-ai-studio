import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { Suspense } from "react";
import { PageSkeleton } from "@/components/feedback/page-skeleton";
import { getModule, modules } from "@/config/modules";
import { ModuleOverview } from "@/modules/workspace/components/module-overview";

/** Every registered module is prerendered at build time. */
export function generateStaticParams() {
  return modules.map((module) => ({ module: module.id }));
}

export async function generateMetadata({ params }: PageProps<"/[module]">): Promise<Metadata> {
  const entry = getModule((await params).module);
  return entry ? { title: entry.name, description: entry.summary } : {};
}

/**
 * The URL param is read inside <Suspense> so all module links share one
 * prefetched App Shell (Next.js instant navigations).
 */
export default function ModulePage({ params }: PageProps<"/[module]">) {
  return (
    <Suspense fallback={<PageSkeleton />}>
      <ModuleContent params={params} />
    </Suspense>
  );
}

async function ModuleContent({ params }: Pick<PageProps<"/[module]">, "params">) {
  const entry = getModule((await params).module);
  if (!entry) notFound();
  return <ModuleOverview module={entry} />;
}
