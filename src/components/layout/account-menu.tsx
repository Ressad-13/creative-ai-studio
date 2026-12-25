"use client";

import { AccountLink } from "@/components/auth/account-link";
import { useToast } from "@/components/feedback/toast";
import { buttonClasses } from "@/components/ui/button";
import { Icon } from "@/components/ui/icon";
import { Menu, MenuItem, MenuSeparator } from "@/components/ui/menu";
import { useSession } from "@/hooks/use-session";
import { cn } from "@/lib/cn";
import { accountRoutes } from "@/modules/accounts/routes";

function initials(name: string): string {
  const parts = name.replace(/@.*/, "").split(/[\s._-]+/).filter(Boolean);
  return (parts.length > 1 ? parts[0][0] + parts[1][0] : (parts[0] ?? "?").slice(0, 2)).toUpperCase();
}

/**
 * Account entry of the top bar. Signed out (or while the session loads): the
 * "Se connecter" link. Signed in: a menu with the account settings and sign out.
 */
export function AccountMenu({ className }: { className?: string }) {
  const { status, account, manager } = useSession();
  const toast = useToast();
  if (status !== "signed_in" || !account) return <AccountLink compact className={className} />;
  const name = account.display_name || account.email;

  return (
    <Menu
      label="Compte"
      trigger={(props) => (
        <button
          type="button"
          {...props}
          aria-label={`Account menu (${name})`}
          className={cn(buttonClasses({ variant: "ghost", size: "md" }, "gap-2 px-1.5 sm:pr-2.5"), className)}
        >
          <span
            aria-hidden
            className="grid size-7 shrink-0 place-items-center rounded-full bg-accent-soft text-2xs font-semibold text-accent-fg ring-1 ring-accent/30"
          >
            {initials(name)}
          </span>
          <span className="hidden max-w-40 truncate text-fg sm:inline">{name}</span>
          <Icon name="chevronDown" size={14} className="hidden text-fg-subtle sm:inline" />
        </button>
      )}
    >
      <div role="presentation" className="flex flex-col px-2.5 pt-2 pb-2">
        <span className="truncate font-medium text-fg">{account.display_name || "Connecté"}</span>
        <span className="truncate text-xs text-fg-muted">{account.email}</span>
      </div>
      <MenuSeparator />
      <MenuItem icon="settings" href={accountRoutes.settings}>
        Réglages du compte
      </MenuItem>
      <MenuSeparator />
      <MenuItem
        icon="signOut"
        onSelect={() => {
          // signOut always clears the local session (and revokes it on the server when reachable).
          void manager?.signOut().then(() => toast.notify({ title: "Déconnecté", tone: "success" }));
        }}
      >
        Se déconnecter
      </MenuItem>
    </Menu>
  );
}
