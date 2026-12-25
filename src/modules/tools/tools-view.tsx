import Link from "next/link";
import { Icon, type IconName } from "@/components/ui/icon";
import { appConfig } from "@/config/app";
import { getModule } from "@/config/modules";
import { BackendStatus } from "@/modules/dashboard/components/backend-status";

type Tool = { href: string; label: string; hint: string; icon: IconName };

/** A tool of a module that is blocked shows why instead of opening an empty page. */
function moduleHint(id: string, hint: string): string {
  return getModule(id)?.status === "blocked" ? "Pas encore disponible" : hint;
}

const GROUPS: readonly { id: string; title: string; tools: readonly Tool[] }[] = [
  {
    id: "device",
    title: "Sur ton téléphone",
    tools: [
      { href: "/model-manager", label: "Détourer", hint: "Enlever le fond d'une photo", icon: "scissors" },
      { href: "/model-manager", label: "Agrandir ×2", hint: "Plus de pixels, plus net", icon: "expand" },
      { href: "/model-manager", label: "Sous-titres", hint: "Transcrire la voix d'une vidéo", icon: "captions" },
    ],
  },
  {
    id: "generate",
    title: "Générer",
    tools: [
      { href: "/image-generation", label: "Générer une image", hint: "À partir d'une description", icon: "image" },
      { href: "/ai-assistant", label: "Assistant créatif", hint: "Idées, scripts, légendes", icon: "assistant" },
      { href: "/video-generation", label: "Vidéo IA", hint: moduleHint("video-generation", "Une vidéo à partir d'un texte"), icon: "clapper" },
    ],
  },
  {
    id: "finish",
    title: "Finition",
    tools: [
      { href: "/color-grading", label: "Étalonnage", hint: "Roues de couleur, looks, LUT", icon: "color" },
      { href: "/export-center", label: "Exporter", hint: "Formats, tailles, file d'attente", icon: "export" },
      { href: "/workflow-studio", label: "Automatisations", hint: "Enchaîner des retouches", icon: "layers" },
    ],
  },
  {
    id: "library",
    title: "Bibliothèque",
    tools: [
      { href: "/media-library", label: "Médias", hint: "Tes photos, vidéos et sons", icon: "library" },
      { href: "/project-management", label: "Projets", hint: "Versions et historique", icon: "projects" },
    ],
  },
];

/**
 * Outils: every tool of the app in plain grouped lists (no cards in cards).
 * Technical state (backend, version) sits in a closed "Détails techniques" section.
 */
export function ToolsView() {
  return (
    <div className="mx-auto flex w-full max-w-3xl animate-fade-in flex-col gap-8 px-5 pt-5 pb-10 lg:px-10 lg:pt-10">
      <header className="flex flex-col gap-2">
        <h1 className="font-display text-[44px] leading-none tracking-tight text-fg">Outils</h1>
        <p className="text-[15px] text-fg-subtle">Détourage, agrandissement et sous-titres tournent sur l&apos;appareil.</p>
      </header>

      {GROUPS.map((group) => (
        <section key={group.id} aria-labelledby={`tools-${group.id}`}>
          <h2 id={`tools-${group.id}`} className="mb-1 text-xs font-semibold tracking-eyebrow text-fg-subtle uppercase">
            {group.title}
          </h2>
          <ul className="flex flex-col">
            {group.tools.map((tool) => (
              <li key={tool.label} className="border-b border-line last:border-b-0">
                <Link
                  href={tool.href}
                  className="group flex min-h-16 items-center gap-4 py-3 transition-colors duration-(--duration-fast)"
                >
                  <Icon name={tool.icon} size={22} className="shrink-0 text-fg" />
                  <span className="flex min-w-0 flex-1 flex-col">
                    <span className="text-base font-semibold text-fg group-hover:underline group-hover:underline-offset-4">
                      {tool.label}
                    </span>
                    <span className="truncate text-sm text-fg-subtle">{tool.hint}</span>
                  </span>
                  <Icon name="chevronRight" size={18} className="shrink-0 text-fg-subtle" />
                </Link>
              </li>
            ))}
          </ul>
        </section>
      ))}

      <details className="group border-t border-line pt-4" data-testid="technical-details">
        <summary className="flex min-h-11 cursor-pointer list-none items-center justify-between text-sm font-medium text-fg-muted">
          Détails techniques
          <Icon name="chevronDown" size={18} className="transition-transform group-open:rotate-180" />
        </summary>
        <div className="flex flex-col gap-4 pt-3">
          <BackendStatus />
          <p className="font-mono text-2xs text-fg-subtle">
            v{appConfig.version} · phase {appConfig.roadmapPhase} ·{" "}
            <Link href="/design" className="underline underline-offset-2">
              Système de design
            </Link>
          </p>
        </div>
      </details>
    </div>
  );
}
