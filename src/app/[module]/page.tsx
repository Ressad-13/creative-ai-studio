import type { Metadata } from "next";
import { notFound } from "next/navigation";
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

export default async function ModulePage({ params }: PageProps<"/[module]">) {
  const entry = getModule((await params).module);
  if (!entry) notFound();
  return <ModuleOverview module={entry} />;
}
