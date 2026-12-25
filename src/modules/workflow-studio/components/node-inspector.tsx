"use client";

import { useId } from "react";
import { Alert } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { FormField } from "@/components/ui/form-field";
import { Icon } from "@/components/ui/icon";
import { Input } from "@/components/ui/input";
import { Select, Textarea } from "@/components/ui/select";
import { Switch } from "@/components/ui/switch";
import { candidateSources, incoming, type Catalog } from "@/services/workflows/graph";
import type { GraphNode, ParamSpec, ParamValue, ValidationIssue, WorkflowGraph } from "@/services/workflows/types";
import type { LibraryImages } from "../use-library-images";
import { MediaPicker } from "./media-picker";

/**
 * Parameters and input connections of the selected node. Connections can be
 * chosen here with native selects: the editor is fully usable without the
 * canvas (keyboard, screen readers, small touch screens).
 */
export function NodeInspector({
  graph,
  catalog,
  node,
  issues,
  images,
  onParam,
  onConnectInput,
  onRemove,
}: {
  graph: WorkflowGraph;
  catalog: Catalog;
  node: GraphNode;
  issues: readonly ValidationIssue[];
  images: LibraryImages;
  onParam: (name: string, value: ParamValue) => void;
  onConnectInput: (port: string, source: { node: string; port: string } | null) => void;
  onRemove: () => void;
}) {
  const baseId = useId();
  const spec = catalog.get(node.type);
  const nodeIssues = issues.filter((item) => item.node_id === node.id);
  const general = nodeIssues.filter((item) => !item.param);
  const paramError = (name: string) => nodeIssues.find((item) => item.param === name && item.severity === "error")?.message ?? null;

  if (!spec) {
    return (
      <Alert tone="danger" title="Type d'étape inconnu">
        Ce serveur ne connaît pas le type d&apos;étape « {node.type} ». Retire cette étape.
      </Alert>
    );
  }

  return (
    <section aria-label={`Réglages de ${spec.label} (${node.id})`} className="flex flex-col gap-4">
      <div className="flex items-start justify-between gap-2">
        <div className="min-w-0">
          <h3 className="font-semibold">{spec.label}</h3>
          <p className="text-xs text-fg-subtle">{node.id}</p>
        </div>
        <Button variant="dangerOutline" size="sm" onClick={onRemove} aria-label={`Retirer ${spec.label} (${node.id})`}>
          <Icon name="trash" size={16} />
          Retirer
        </Button>
      </div>
      <p className="text-sm text-fg-muted">{spec.description}</p>
      {!spec.available && (
        <Alert tone="info" title="Indisponible sur ce serveur">
          {spec.unavailable_reason}
        </Alert>
      )}
      {general.length > 0 && (
        <ul className="flex flex-col gap-1 text-sm" aria-label="Problèmes de cette étape">
          {general.map((item, index) => (
            <li key={index} className={item.severity === "error" ? "text-danger" : "text-warning"}>
              {item.message}
            </li>
          ))}
        </ul>
      )}

      {spec.inputs.length > 0 && (
        <fieldset className="flex flex-col gap-3">
          <legend className="mb-1 text-sm font-semibold">Entrées</legend>
          {spec.inputs.map((port) => {
            const current = incoming(graph, node.id, port.name);
            const options = candidateSources(graph, catalog, node.id, port.name);
            const value = current ? `${current.source}|${current.source_port}` : "";
            return (
              <FormField key={port.name} id={`${baseId}-in-${port.name}`} label={`${port.label} (${port.type})`} required={port.required}>
                {(control) => (
                  <Select
                    {...control}
                    value={value}
                    onChange={(event) => {
                      const [source, sourcePort] = event.target.value.split("|");
                      onConnectInput(port.name, source ? { node: source, port: sourcePort } : null);
                    }}
                  >
                    <option value="">Non connecté</option>
                    {options.map(({ node: source, port: out }) => (
                      <option key={`${source.id}|${out.name}`} value={`${source.id}|${out.name}`}>
                        {(catalog.get(source.type)?.label ?? source.type) + ` (${source.id})`}
                      </option>
                    ))}
                  </Select>
                )}
              </FormField>
            );
          })}
        </fieldset>
      )}

      {spec.params.length > 0 && (
        <fieldset className="flex flex-col gap-3">
          <legend className="mb-1 text-sm font-semibold">Réglages</legend>
          {spec.params.map((param) => (
            <ParamField
              key={param.name}
              id={`${baseId}-${param.name}`}
              param={param}
              nodeType={node.type}
              value={node.params[param.name] ?? null}
              error={paramError(param.name)}
              images={images}
              onChange={(value) => onParam(param.name, value)}
            />
          ))}
        </fieldset>
      )}
    </section>
  );
}

function ParamField({
  id,
  param,
  nodeType,
  value,
  error,
  images,
  onChange,
}: {
  id: string;
  param: ParamSpec;
  nodeType: string;
  value: ParamValue;
  error: string | null;
  images: LibraryImages;
  onChange: (value: ParamValue) => void;
}) {
  const defaultHint = param.default !== null && param.default !== "" && param.kind !== "boolean" ? `Default: ${String(param.default)}.` : "";
  const range =
    (param.kind === "integer" || param.kind === "number") && (param.minimum !== null || param.maximum !== null)
      ? `De ${param.minimum ?? "…"} à ${param.maximum ?? "…"}.`
      : "";
  const hint = [param.help, range, defaultHint].filter(Boolean).join(" ") || undefined;

  if (param.kind === "boolean") {
    const checked = typeof value === "boolean" ? value : Boolean(param.default);
    return <Switch checked={checked} onCheckedChange={(next) => onChange(next)} label={param.label} description={param.help || undefined} />;
  }
  return (
    <FormField id={id} label={param.label} hint={hint} error={error} required={param.required}>
      {(control) => {
        if (param.kind === "enum") {
          return (
            <Select {...control} value={value === null ? "" : String(value)} onChange={(event) => onChange(event.target.value || null)}>
              {!param.required || param.default === null ? <option value="">{param.default !== null ? `Par défaut (${String(param.default)})` : "Choisir…"}</option> : null}
              {param.options.map((option) => (
                <option key={option} value={option}>
                  {option.replaceAll("_", " ")}
                </option>
              ))}
            </Select>
          );
        }
        if (param.kind === "media") {
          return <MediaPicker images={images} value={typeof value === "string" ? value : null} onChange={onChange} emptyLabel="L'image donnée à chaque exécution" control={control} />;
        }
        if (param.kind === "integer" || param.kind === "number") {
          return (
            <Input
              {...control}
              type="number"
              inputMode={param.kind === "integer" ? "numeric" : "decimal"}
              step={param.kind === "integer" ? 1 : "any"}
              min={param.minimum ?? undefined}
              max={param.maximum ?? undefined}
              placeholder={param.default !== null ? String(param.default) : undefined}
              value={typeof value === "number" ? value : ""}
              onChange={(event) => {
                const text = event.target.value;
                onChange(text === "" || Number.isNaN(event.target.valueAsNumber) ? null : event.target.valueAsNumber);
              }}
            />
          );
        }
        const text = typeof value === "string" ? value : "";
        if (nodeType === "text") {
          return <Textarea {...control} value={text} maxLength={param.max_length ?? undefined} onChange={(event) => onChange(event.target.value)} />;
        }
        return <Input {...control} value={text} maxLength={param.max_length ?? undefined} onChange={(event) => onChange(event.target.value)} />;
      }}
    </FormField>
  );
}
