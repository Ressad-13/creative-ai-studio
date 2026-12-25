"use client";

import { Button } from "@/components/ui/button";
import { Card, CardBody, CardHeader, CardTitle } from "@/components/ui/card";
import { Icon } from "@/components/ui/icon";
import { Pill, type PillTone } from "@/components/ui/pill";
import { Skeleton } from "@/components/ui/skeleton";
import { appConfig } from "@/config/app";
import { useBackendHealth, type BackendHealthState } from "@/hooks/use-backend-health";
import type { ApiError } from "@/services/api/client";
import type { DependencyCheck } from "@/types/health";

const dependencyLabels = { database: "PostgreSQL", redis: "Redis" } as const;

const checkTone: Record<DependencyCheck["status"], PillTone> = {
  ok: "success",
  error: "danger",
  not_configured: "neutral",
};

const checkLabel: Record<DependencyCheck["status"], string> = {
  ok: "OK",
  error: "Erreur",
  not_configured: "Non configuré",
};

function errorHint(error: ApiError): string {
  switch (error.kind) {
    case "network":
      return "Vérifie que le serveur tourne et que CORS_ORIGINS autorise l'origine de cette page.";
    case "timeout":
      return "Le serveur est lent ou bloqué. Réessaie.";
    case "http":
      return error.status ? `HTTP ${error.status}${error.code ? ` (${error.code})` : ""}.` : "";
    case "invalid_response":
      return "Vérifie que NEXT_PUBLIC_API_URL pointe vers l'API de Creative AI Studio.";
  }
}

function headerPill(state: BackendHealthState) {
  if (state.phase === "loading") return <Pill tone="info" pulse>Vérification</Pill>;
  if (state.phase === "error") return <Pill tone="danger">Injoignable</Pill>;
  return state.data.status === "ok" ? (
    <Pill tone="success">Connecté</Pill>
  ) : (
    <Pill tone="warning">Dégradé</Pill>
  );
}

export function BackendStatus() {
  const { state, refresh } = useBackendHealth();
  const settled = state.phase === "loading" ? state.previous : state;

  return (
    <Card role="region" aria-labelledby="backend-status-title" aria-busy={state.phase === "loading"}>
      <CardHeader>
        <CardTitle id="backend-status-title">API du serveur</CardTitle>
        <div aria-live="polite">{headerPill(state)}</div>
      </CardHeader>
      <CardBody className="flex flex-col gap-4">
        <p className="truncate font-mono text-xs text-fg-subtle" title={appConfig.apiBaseUrl}>
          GET {appConfig.apiBaseUrl}/health
        </p>

        {!settled && (
          <div className="flex flex-col gap-2" aria-hidden>
            <Skeleton className="h-4 w-3/4" />
            <Skeleton className="h-4 w-1/2" />
            <Skeleton className="h-4 w-2/3" />
          </div>
        )}

        {settled?.phase === "error" && (
          <div role="alert" className="flex gap-2.5 rounded-md border border-danger/25 bg-danger/8 p-3">
            <Icon name="alert" size={18} className="mt-0.5 shrink-0 text-danger" />
            <div>
              <p className="font-medium text-fg">{settled.error.message}</p>
              <p className="mt-1 text-xs">{errorHint(settled.error)}</p>
            </div>
          </div>
        )}

        {settled?.phase === "success" && (
          <dl className="flex flex-col gap-2">
            <div className="flex justify-between gap-4">
              <dt>Version</dt>
              <dd className="font-mono text-fg">{settled.data.version}</dd>
            </div>
            <div className="flex justify-between gap-4">
              <dt>Environnement</dt>
              <dd className="text-fg">{settled.data.environment}</dd>
            </div>
            <div className="flex justify-between gap-4">
              <dt>Aller-retour</dt>
              <dd className="font-mono text-fg">{settled.durationMs} ms</dd>
            </div>
            {(Object.keys(dependencyLabels) as Array<keyof typeof dependencyLabels>).map((key) => {
              const check = settled.data.checks[key];
              return (
                <div key={key} className="flex items-center justify-between gap-4">
                  <dt>{dependencyLabels[key]}</dt>
                  <dd className="flex items-center gap-2">
                    {check.latency_ms !== null && (
                      <span className="font-mono text-xs text-fg-subtle">{check.latency_ms} ms</span>
                    )}
                    <Pill tone={checkTone[check.status]}>
                      <span title={check.detail ?? undefined}>{checkLabel[check.status]}</span>
                    </Pill>
                  </dd>
                </div>
              );
            })}
          </dl>
        )}

        <div className="flex items-center justify-between gap-3 border-t border-line pt-3">
          <span className="text-xs text-fg-subtle">
            {settled ? `Vérifié à ${settled.checkedAt.toLocaleTimeString("fr")}` : "Contact du serveur…"}
          </span>
          <Button variant="secondary" onClick={refresh} disabled={state.phase === "loading"}>
            Vérifier à nouveau
          </Button>
        </div>
      </CardBody>
    </Card>
  );
}
