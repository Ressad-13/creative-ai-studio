import { ButtonLink } from "@/components/ui/button";
import { Icon } from "@/components/ui/icon";

export default function NotFound() {
  return (
    <div className="mx-auto flex min-h-[70dvh] max-w-md animate-fade-in flex-col items-center justify-center gap-4 px-6 text-center">
      <p className="font-mono text-xs tracking-widest text-fg-subtle">404</p>
      <h1 className="text-2xl font-semibold tracking-tight text-fg">Page introuvable</h1>
      <p className="text-sm text-fg-muted">Cette page n&apos;existe pas ou a été déplacée.</p>
      <ButtonLink href="/" variant="secondary">
        <Icon name="arrowLeft" size={16} />
        Retour à l&apos;accueil
      </ButtonLink>
    </div>
  );
}
