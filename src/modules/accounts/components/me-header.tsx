import Link from "next/link";
import { DeviceAiSettings, deviceRuntime } from "@/components/pwa/device-ai-settings";
import { Icon, type IconName } from "@/components/ui/icon";
import type { AccountResponse } from "@/types/accounts";

const SHORTCUTS: readonly { href: string; label: string; icon: IconName }[] = [
  { href: "/project-management", label: "Projets", icon: "projects" },
  { href: "/media-library", label: "Fichiers", icon: "library" },
  { href: "/ai-assistant", label: "Conversations", icon: "assistant" },
  { href: "/image-generation", label: "Créations", icon: "sparkles" },
];

/** "Me" tab: who is signed in, shortcuts to their own content and, in the device app, its AI service. */
export function MeHeader({ account }: { account: AccountResponse }) {
  const name = account.display_name?.trim() || account.email;
  return (
    <>
      <div className="flex items-center gap-4" data-testid="me-header">
        <span aria-hidden className="grid size-16 shrink-0 place-items-center rounded-full bg-surface-raised font-display text-3xl text-fg">
          {name.charAt(0).toUpperCase()}
        </span>
        <span className="flex min-w-0 flex-col">
          <span className="truncate font-display text-[28px] leading-tight text-fg">{name}</span>
          {name !== account.email && <span className="truncate text-sm text-fg-muted">{account.email}</span>}
        </span>
      </div>
      <nav aria-label="Ton contenu">
        <ul className="-mx-2 grid grid-cols-4 gap-1">
          {SHORTCUTS.map((item) => (
            <li key={item.href}>
              <Link
                href={item.href}
                className="flex min-h-16 flex-col items-center justify-center gap-1 rounded-lg text-center text-xs text-fg-muted transition-colors duration-(--duration-fast) hover:bg-surface-hover hover:text-fg"
              >
                <Icon name={item.icon} size={22} />
                {item.label}
              </Link>
            </li>
          ))}
        </ul>
      </nav>
      {deviceRuntime && (
        <div id="device-ai">
          <DeviceAiSettings />
        </div>
      )}
    </>
  );
}
