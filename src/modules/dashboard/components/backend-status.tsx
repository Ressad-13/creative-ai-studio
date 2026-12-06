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
  error: "Error",
  not_configured: "Not configured",
};

function errorHint(error: ApiError): string {
  switch (error.kind) {
    case "network":
      return "Make sure the backend is running and that CORS_ORIGINS allows this page's origin.";
    case "timeout":
      return "The backend is running slowly or is blocked. Try again.";
    case "http":
      return error.status ? `HTTP ${error.status}${error.code ? ` (${error.code})` : ""}.` : "";
    case "invalid_response":
      return "Check that NEXT_PUBLIC_API_URL points to the Creative AI Studio API.";
  }
}

function headerPill(state: BackendHealthState) {
  if (state.phase === "loading") return <Pill tone="info" pulse>Checking</Pill>;
  if (state.phase === "error") return <Pill tone="danger">Unreachable</Pill>;
  return state.data.status === "ok" ? (
    <Pill tone="success">Connected</Pill>
  ) : (
    <Pill tone="warning">Degraded</Pill>
  );
}

export function BackendStatus() {
  const { state, refresh } = useBackendHealth();
  const settled = state.phase === "loading" ? state.previous : state;

  return (
    <Card role="region" aria-labelledby="backend-status-title" aria-busy={state.phase === "loading"}>
      <CardHeader>
        <CardTitle id="backend-status-title">Backend API</CardTitle>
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
              <dt>Environment</dt>
              <dd className="text-fg">{settled.data.environment}</dd>
            </div>
            <div className="flex justify-between gap-4">
              <dt>Round trip</dt>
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
            {settled ? `Checked at ${settled.checkedAt.toLocaleTimeString()}` : "Contacting backend…"}
          </span>
          <Button variant="secondary" onClick={refresh} disabled={state.phase === "loading"}>
            Check again
          </Button>
        </div>
      </CardBody>
    </Card>
  );
}
