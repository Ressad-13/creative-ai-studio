import Link from "next/link";
import { DeviceAiSettings, deviceRuntime } from "@/components/pwa/device-ai-settings";
import { Icon, type IconName } from "@/components/ui/icon";
import type { AccountResponse } from "@/types/accounts";

const SHORTCUTS: readonly { href: string; label: string; icon: IconName }[] = [
  { href: "/project-management", label: "Projects", icon: "projects" },
  { href: "/media-library", label: "Files", icon: "library" },
  { href: "/ai-assistant", label: "Conversations", icon: "assistant" },
  { href: "/image-generation", label: "Creations", icon: "sparkles" },
];

/** "Me" tab: who is signed in, shortcuts to their own content and, in the device app, its AI service. */
export function MeHeader({ account }: { account: AccountResponse }) {
  const name = account.display_name?.trim() || account.email;
  return (
    <>
      <div className="flex items-center gap-4" data-testid="me-header">
        <span aria-hidden className="grid size-16 shrink-0 place-items-center rounded-full bg-accent text-2xl font-semibold text-accent-contrast">
          {name.charAt(0).toUpperCase()}
        </span>
        <span className="flex min-w-0 flex-col">
          <span className="truncate text-lg font-semibold text-fg">{name}</span>
          {name !== account.email && <span className="truncate text-sm text-fg-muted">{account.email}</span>}
        </span>
      </div>
      <nav aria-label="Your content">
        <ul className="grid grid-cols-4 gap-2 rounded-xl border border-line bg-surface p-2">
          {SHORTCUTS.map((item) => (
            <li key={item.href}>
              <Link
                href={item.href}
                className="flex min-h-16 flex-col items-center justify-center gap-1 rounded-lg text-center text-2xs text-fg-muted transition-colors duration-(--duration-fast) hover:bg-surface-hover hover:text-fg"
              >
                <Icon name={item.icon} size={20} />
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
