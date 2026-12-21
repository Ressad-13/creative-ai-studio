import Link from "next/link";
import { Icon, type IconName } from "@/components/ui/icon";
import { modules } from "@/config/modules";

/** Studios and tools that work today (statuses from src/config/modules.ts). */
const tools = modules.filter((module) => module.status !== "not_started");

const BIG: readonly { href: string; label: string; hint: string; icon: IconName }[] = [
  { href: "/video-studio", label: "New video", hint: "Cut, titles, export", icon: "video" },
  { href: "/photo-studio", label: "Edit a photo", hint: "Light, colour, curves", icon: "photo" },
];

/**
 * Start screen on a phone: the two most used actions as large buttons, then
 * every working studio as an icon grid within reach of the thumb.
 */
export function QuickCreate() {
  return (
    <section aria-labelledby="quick-create-title" className="flex flex-col gap-4" data-testid="quick-create">
      <h2 id="quick-create-title" className="sr-only">
        Create
      </h2>
      <div className="grid grid-cols-2 gap-3">
        {BIG.map((item) => (
          <Link
            key={item.href}
            href={item.href}
            className="group flex min-h-28 flex-col justify-between gap-3 rounded-xl border border-line bg-surface p-4 shadow-panel transition-colors duration-(--duration-fast) hover:bg-surface-hover"
          >
            <span className="grid size-11 place-items-center rounded-lg bg-accent text-accent-contrast">
              <Icon name={item.icon} size={22} />
            </span>
            <span className="flex flex-col">
              <span className="text-base font-semibold text-fg">{item.label}</span>
              <span className="text-xs text-fg-muted">{item.hint}</span>
            </span>
          </Link>
        ))}
      </div>
      <ul className="grid grid-cols-4 gap-x-2 gap-y-4" aria-label="Studios and tools">
        {tools.map((module) => (
          <li key={module.id}>
            <Link
              href={`/${module.id}`}
              className="flex min-h-16 flex-col items-center gap-1.5 rounded-lg px-1 py-2 text-center transition-colors duration-(--duration-fast) hover:bg-surface-hover"
            >
              <span className="grid size-11 place-items-center rounded-lg border border-line bg-surface-raised text-fg">
                <Icon name={module.icon} size={20} />
              </span>
              <span className="text-2xs leading-tight text-fg-muted">{module.name}</span>
            </Link>
          </li>
        ))}
      </ul>
    </section>
  );
}
