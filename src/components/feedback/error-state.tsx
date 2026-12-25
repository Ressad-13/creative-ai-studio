import { Button, ButtonLink } from "@/components/ui/button";
import { Icon } from "@/components/ui/icon";

interface ErrorStateProps {
  title?: string;
  message?: string;
  /** Server error identifier, safe to show; matches server-side logs. */
  digest?: string;
  onRetry?: () => void;
}

/**
 * Shared error presentation. Never renders raw error messages or stack
 * traces, which may contain sensitive details (SECURITY.md §4).
 */
export function ErrorState({
  title = "Un problème est survenu",
  message = "Une erreur inattendue a interrompu cet écran. Tes fichiers n'ont pas été modifiés.",
  digest,
  onRetry,
}: ErrorStateProps) {
  return (
    <div
      role="alert"
      className="mx-auto flex min-h-[70dvh] max-w-md animate-fade-in flex-col items-center justify-center gap-4 px-6 text-center"
    >
      <span className="grid size-12 place-items-center rounded-full border border-danger/30 bg-danger/10 text-danger">
        <Icon name="alert" />
      </span>
      <h1 className="text-xl font-semibold tracking-tight text-fg">{title}</h1>
      <p className="text-sm text-fg-muted">{message}</p>
      {digest && <p className="font-mono text-xs text-fg-subtle">Reference: {digest}</p>}
      <div className="flex flex-wrap justify-center gap-2">
        {onRetry && <Button onClick={onRetry}>Réessayer</Button>}
        <ButtonLink href="/" variant="secondary">
          Accueil
        </ButtonLink>
      </div>
    </div>
  );
}
