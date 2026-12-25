"use client";

import Link from "next/link";
import { Icon } from "@/components/ui/icon";
import { useSession } from "@/hooks/use-session";
import { cn } from "@/lib/cn";
import { accountRoutes } from "@/modules/accounts/routes";

/** Shell entry to the account: "Se connecter" when signed out, the account name otherwise. */
export function AccountLink({ className, compact = false }: { className?: string; compact?: boolean }) {
  const { status, account } = useSession();
  const signedIn = status === "signed_in" && account;
  const label = signedIn ? account.display_name || account.email : "Se connecter";

  return (
    <Link
      href={signedIn ? accountRoutes.settings : accountRoutes.signIn}
      aria-label={signedIn ? `Your account (${label})` : "Se connecter"}
      className={cn(
        "flex min-h-11 min-w-11 items-center gap-2 rounded-md px-2.5 text-sm text-fg-muted transition-colors duration-150 hover:bg-surface-hover hover:text-fg",
        status === "loading" && "opacity-60",
        className,
      )}
    >
      <Icon name="user" size={18} className="shrink-0" />
      <span className={cn("truncate", compact && "sr-only sm:not-sr-only")}>{label}</span>
    </Link>
  );
}
