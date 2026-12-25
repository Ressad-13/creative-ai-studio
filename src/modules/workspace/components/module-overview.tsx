import { PageContainer, PageHeader } from "@/components/layout/page-header";
import { ButtonLink } from "@/components/ui/button";
import { Card, CardBody, CardHeader, CardTitle } from "@/components/ui/card";
import { Icon } from "@/components/ui/icon";
import { StatusBadge } from "@/components/ui/status-badge";
import { moduleGroupLabels } from "@/config/modules";
import type { ModuleDefinition } from "@/types/module";

/**
 * Status page for a module whose engine does not exist yet.
 * It deliberately contains no editing controls: it only states what is
 * planned and when, so the interface never suggests unavailable functionality.
 */
export function ModuleOverview({ module }: { module: ModuleDefinition }) {
  return (
    <PageContainer>
      <PageHeader
        eyebrow={moduleGroupLabels[module.group]}
        title={module.name}
        description={module.summary}
        actions={
          <ButtonLink href="/" variant="secondary">
            <Icon name="arrowLeft" size={16} />
            Accueil
          </ButtonLink>
        }
      />

      {module.blocker && (
        <Card>
          <CardHeader>
            <CardTitle>Pourquoi ce n&apos;est pas disponible</CardTitle>
          </CardHeader>
          <CardBody>
            <p data-testid="module-blocker">{module.blocker}</p>
          </CardBody>
        </Card>
      )}

      <div className="grid gap-6 lg:grid-cols-3">
        <Card className="lg:col-span-2">
          <CardHeader>
            <CardTitle>Contenu prévu</CardTitle>
          </CardHeader>
          <CardBody>
            <p className="mb-4">
              Ces fonctions sont décrites dans FEATURES.md. Aucune n&apos;est encore faite.
            </p>
            <ul className="flex flex-col gap-2">
              {module.plannedCapabilities.map((capability) => (
                <li
                  key={capability}
                  className="flex items-start gap-3 rounded-md border border-line bg-surface-raised/60 px-3 py-2.5"
                >
                  <span aria-hidden className="mt-2 size-1.5 shrink-0 rounded-full bg-fg-subtle" />
                  <span className="text-fg">{capability}</span>
                </li>
              ))}
            </ul>
          </CardBody>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle>État</CardTitle>
            <StatusBadge status={module.status} />
          </CardHeader>
          <CardBody>
            <dl className="flex flex-col gap-3">
              <div className="flex justify-between gap-4">
                <dt>Étape prévue</dt>
                <dd className="font-mono text-fg">{module.roadmapPhase}</dd>
              </div>
              <div className="flex justify-between gap-4">
                <dt>Moteur de traitement</dt>
                <dd className="text-fg">Indisponible</dd>
              </div>
            </dl>
            <p className="mt-4 border-t border-line pt-4 text-xs leading-relaxed">
              Cet espace ouvrira quand son moteur de traitement sera fait et testé.
            </p>
          </CardBody>
        </Card>
      </div>
    </PageContainer>
  );
}
