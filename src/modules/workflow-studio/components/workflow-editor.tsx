"use client";

import { useCallback, useId, useMemo, useState } from "react";
import { Alert } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { FormField } from "@/components/ui/form-field";
import { Icon } from "@/components/ui/icon";
import { Input } from "@/components/ui/input";
import { SegmentedControl } from "@/components/ui/segmented-control";
import { Select } from "@/components/ui/select";
import { cn } from "@/lib/cn";
import type { MediaApi } from "@/services/media/media-api";
import {
  addNode,
  connect,
  disconnect,
  hasErrors,
  layoutByDepth,
  moveNode,
  needsRunInput,
  removeNode,
  setParam,
  topologicalOrder,
  validateGraph,
  type Catalog,
} from "@/services/workflows/graph";
import type { NodeCategory, NodeStatus, NodeTypeSpec, Run, Workflow, WorkflowGraph, WorkflowTrigger } from "@/services/workflows/types";
import { describeWorkflowError, type WorkflowService } from "@/services/workflows/workflows-api";
import { useLibraryImages } from "../use-library-images";
import { NodeCanvas, PALETTE_MIME } from "./node-canvas";
import { NodeInspector } from "./node-inspector";
import { RunPanel } from "./run-panel";
import { NodeStatusPill } from "./run-status";

type View = "canvas" | "list";

const categoryLabels: Record<NodeCategory, string> = {
  input: "Entrées",
  transform: "Transformer",
  adjust: "Réglages",
  ai: "AI",
  output: "Sortie",
};

/** A new workflow starts with a library image connected to "Enregistrer dans la bibliothèque". */
function starterGraph(catalog: Catalog): WorkflowGraph {
  const input = catalog.get("media_input");
  const output = catalog.get("output");
  if (!input || !output) return { nodes: [], edges: [] };
  let graph = addNode({ nodes: [], edges: [] }, input).graph;
  graph = addNode(graph, output).graph;
  const linked = connect(graph, catalog, "n1", "image", "n2", "image");
  return linked.ok ? linked.graph : graph;
}

function initialView(): View {
  if (typeof window === "undefined" || !window.matchMedia) return "list";
  return window.matchMedia("(min-width: 1024px) and (pointer: fine)").matches ? "canvas" : "list";
}

export function WorkflowEditor({
  service,
  mediaApi,
  catalog,
  types,
  initial,
  onClose,
}: {
  service: WorkflowService;
  mediaApi: MediaApi;
  catalog: Catalog;
  types: NodeTypeSpec[];
  initial: Workflow | null;
  onClose: () => void;
}) {
  const ids = useId();
  const [saved, setSaved] = useState<Workflow | null>(initial);
  const [name, setName] = useState(initial?.name ?? "Nouvelle automatisation");
  const [trigger, setTrigger] = useState<WorkflowTrigger>(initial?.trigger ?? "manual");
  const [graph, setGraph] = useState<WorkflowGraph>(() => {
    if (!initial) return starterGraph(catalog);
    const g = initial.graph;
    return g.nodes.length > 1 && g.nodes.every((node) => node.position.x === 0 && node.position.y === 0) ? layoutByDepth(g) : g;
  });
  const [dirty, setDirty] = useState(initial === null);
  const [selected, setSelected] = useState<string | null>(null);
  const [view, setView] = useState<View>(initialView);
  const [saving, setSaving] = useState(false);
  const [message, setMessage] = useState<{ tone: "danger" | "success" | "info"; text: string } | null>(null);
  const [run, setRun] = useState<Run | null>(null);
  const [addType, setAddType] = useState<string>("");
  const images = useLibraryImages(mediaApi);

  const issues = useMemo(() => {
    const local = validateGraph(graph, catalog, trigger);
    return !dirty && saved ? saved.validation.issues : local;
  }, [graph, catalog, trigger, dirty, saved]);
  const errors = issues.filter((item) => item.severity === "error");
  const nameError = name.trim() === "" ? "Donne un nom à l'automatisation." : name.length > 200 ? "200 caractères au maximum." : null;

  const edit = useCallback((next: WorkflowGraph) => {
    setGraph(next);
    setDirty(true);
    setMessage(null);
  }, []);

  const nodeStatuses = useMemo(() => new Map<string, NodeStatus>(run ? run.nodes.map((node) => [node.node_id, node.status]) : []), [run]);

  function add(type: NodeTypeSpec, position?: { x: number; y: number }) {
    const result = addNode(graph, type, position);
    edit(result.graph);
    setSelected(result.node.id);
    setMessage({ tone: "info", text: `${type.label} ajoutée (${result.node.id}).` });
  }

  function link(source: string, sourcePort: string, target: string, targetPort: string) {
    const result = connect(graph, catalog, source, sourcePort, target, targetPort);
    if (result.ok) {
      edit(result.graph);
      setMessage({ tone: "info", text: `${source} relié à ${target}.` });
    } else setMessage({ tone: "danger", text: result.reason });
  }

  function remove(nodeId: string) {
    edit(removeNode(graph, nodeId));
    if (selected === nodeId) setSelected(null);
    setMessage({ tone: "info", text: `Étape ${nodeId} retirée.` });
  }

  /** Saves if needed; resolves to the saved workflow, or null. */
  async function save(): Promise<Workflow | null> {
    if (!dirty && saved) return saved;
    if (nameError) {
      setMessage({ tone: "danger", text: nameError });
      return null;
    }
    setSaving(true);
    try {
      const body = { name: name.trim(), description: saved?.description ?? "", graph, trigger };
      const result = saved ? await service.update(saved.id, saved.version, body) : await service.create(body);
      setSaved(result);
      setGraph(result.graph);
      setDirty(false);
      setMessage({ tone: "success", text: result.validation.valid ? "Enregistrée." : "Enregistrée comme brouillon : corrige les problèmes pour la lancer." });
      return result;
    } catch (error) {
      setMessage({ tone: "danger", text: describeWorkflowError(error).message });
      return null;
    } finally {
      setSaving(false);
    }
  }

  async function reloadValidation() {
    if (!saved) return;
    try {
      const fresh = await service.get(saved.id);
      setSaved(fresh);
      if (!dirty) setGraph(fresh.graph);
    } catch {
      // The local validation stays shown.
    }
  }

  const selectedNode = graph.nodes.find((node) => node.id === selected) ?? null;
  const order = topologicalOrder(graph);
  const listed = order ? order.map((nodeId) => graph.nodes.find((node) => node.id === nodeId)!) : graph.nodes;
  const byCategory = (Object.keys(categoryLabels) as NodeCategory[]).map((category) => ({
    category,
    items: types.filter((type) => type.category === category),
  }));

  const inspector = selectedNode ? (
    <NodeInspector
      graph={graph}
      catalog={catalog}
      node={selectedNode}
      issues={issues}
      images={images}
      onParam={(param, value) => edit(setParam(graph, selectedNode.id, param, value))}
      onConnectInput={(port, source) => (source ? link(source.node, source.port, selectedNode.id, port) : edit(disconnect(graph, selectedNode.id, port)))}
      onRemove={() => remove(selectedNode.id)}
    />
  ) : (
    <p className="text-sm text-fg-muted">Sélectionne une étape pour changer ses réglages et ses liens.</p>
  );

  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-wrap items-end gap-3">
        <Button variant="ghost" onClick={() => (!dirty || window.confirm("Quitter sans enregistrer tes modifications ?") ? onClose() : undefined)}>
          <Icon name="arrowLeft" size={18} />
          Toutes les automatisations
        </Button>
        <FormField id={`${ids}-name`} label="Nom" error={nameError} required className="min-w-48 flex-1">
          {(control) => (
            <Input
              {...control}
              value={name}
              maxLength={200}
              onChange={(event) => {
                setName(event.target.value);
                setDirty(true);
              }}
            />
          )}
        </FormField>
        <FormField id={`${ids}-trigger`} label="Exécutions" required className="min-w-48">
          {(control) => (
            <Select
              {...control}
              value={trigger}
              onChange={(event) => {
                setTrigger(event.target.value as WorkflowTrigger);
                setDirty(true);
              }}
            >
              <option value="manual">Quand je la lance</option>
              <option value="media_import">Automatiquement à chaque image importée</option>
            </Select>
          )}
        </FormField>
        <Button onClick={() => save()} loading={saving} disabled={!dirty && saved !== null}>
          <Icon name="check" size={18} />
          {dirty || !saved ? "Enregistrer" : "Enregistré"}
        </Button>
      </div>
      {message && (
        <p role="status" className={cn("text-sm", message.tone === "danger" ? "text-danger" : message.tone === "success" ? "text-success" : "text-fg-muted")}>
          {message.text}
        </p>
      )}
      {trigger === "media_import" && (
        <Alert tone="info" title="Automatisation à l'import">
          Chaque image JPEG, PNG, WebP ou TIFF importée dans ta bibliothèque lance cette automatisation une fois prête. Les images enregistrées par les automatisations ne la relancent jamais.
        </Alert>
      )}

      <div className="flex flex-wrap items-center justify-between gap-3">
        <SegmentedControl
          label="Vue de l'éditeur"
          value={view}
          onValueChange={setView}
          options={[
            { value: "canvas", label: "Canevas", icon: "grid" },
            { value: "list", label: "Liste", icon: "menu" },
          ]}
        />
        {view === "canvas" && (
          <Button variant="ghost" size="sm" onClick={() => edit(layoutByDepth(graph))}>
            Ranger la disposition
          </Button>
        )}
      </div>

      <div className={cn("grid gap-4", view === "canvas" ? "lg:grid-cols-[12rem_minmax(0,1fr)] 2xl:grid-cols-[12rem_minmax(0,1fr)_20rem]" : "lg:grid-cols-[minmax(0,1fr)_22rem]")}>
        <nav aria-label="Étapes disponibles" className={cn("flex flex-col gap-3", view === "list" && "lg:col-start-2 lg:row-start-1 lg:self-start")}>
          {view === "canvas" ? (
            byCategory.map(({ category, items }) =>
              items.length === 0 ? null : (
                <div key={category} className="flex flex-col gap-1">
                  <h3 className="text-xs font-semibold tracking-wide text-fg-subtle uppercase">{categoryLabels[category]}</h3>
                  {items.map((type) => (
                    <button
                      key={type.type}
                      type="button"
                      draggable
                      onDragStart={(event) => {
                        event.dataTransfer.setData(PALETTE_MIME, type.type);
                        event.dataTransfer.effectAllowed = "copy";
                      }}
                      onClick={() => add(type)}
                      title={type.available ? type.description : (type.unavailable_reason ?? "")}
                      aria-label={`Ajouter ${type.label}${type.available ? "" : " (indisponible sur ce serveur)"}`}
                      className="flex min-h-11 items-center gap-2 rounded-md border border-line bg-surface-raised px-3 text-left text-sm hover:border-line-strong hover:bg-surface-hover"
                    >
                      <Icon name="plus" size={16} />
                      <span className="flex-1">{type.label}</span>
                      {!type.available && <span className="text-2xs text-fg-subtle">indisponible</span>}
                    </button>
                  ))}
                </div>
              ),
            )
          ) : (
            <div className="flex items-end gap-2">
              <FormField id={`${ids}-add`} label="Ajouter une étape" className="flex-1">
                {(control) => (
                  <Select {...control} value={addType} onChange={(event) => setAddType(event.target.value)}>
                    <option value="">Choisir une étape…</option>
                    {byCategory.map(({ category, items }) => (
                      <optgroup key={category} label={categoryLabels[category]}>
                        {items.map((type) => (
                          <option key={type.type} value={type.type}>
                            {type.label}
                            {type.available ? "" : " (indisponible)"}
                          </option>
                        ))}
                      </optgroup>
                    ))}
                  </Select>
                )}
              </FormField>
              <Button
                variant="secondary"
                disabled={!addType}
                onClick={() => {
                  const type = catalog.get(addType);
                  if (type) add(type);
                  setAddType("");
                }}
              >
                Ajouter
              </Button>
            </div>
          )}
        </nav>

        {view === "canvas" ? (
          <>
            <NodeCanvas
              graph={graph}
              catalog={catalog}
              issues={issues}
              selected={selected}
              nodeStatuses={nodeStatuses}
              onSelect={setSelected}
              onMove={(nodeId, position) => edit(moveNode(graph, nodeId, position))}
              onConnect={link}
              onRemove={remove}
              onDropType={(type, position) => {
                const spec = catalog.get(type);
                if (spec) add(spec, position);
              }}
            />
            <aside aria-label="Panneau" className="flex flex-col gap-3 lg:col-start-2 2xl:col-start-3">
              {inspector}
            </aside>
          </>
        ) : (
          <ol aria-label="Étapes de l'automatisation" className="flex flex-col gap-2 lg:col-start-1 lg:row-start-1">
            {listed.length === 0 && <li className="text-sm text-fg-muted">Aucune étape pour l&apos;instant : ajoutes-en une.</li>}
            {listed.map((node) => {
              const spec = catalog.get(node.type);
              const nodeErrors = issues.filter((item) => item.node_id === node.id && item.severity === "error").length;
              const status = nodeStatuses.get(node.id);
              const isSelected = selected === node.id;
              return (
                <li key={node.id} className={cn("rounded-lg border bg-surface-raised", isSelected ? "border-accent" : nodeErrors ? "border-danger" : "border-line")}>
                  <button
                    type="button"
                    aria-expanded={isSelected}
                    onClick={() => setSelected(isSelected ? null : node.id)}
                    className="flex min-h-14 w-full items-center gap-3 px-3 text-left"
                  >
                    <span className="min-w-0 flex-1">
                      <span className="block font-medium">{spec?.label ?? node.type}</span>
                      <span className="block text-xs text-fg-subtle">
                        {node.id}
                        {graph.edges.filter((edge) => edge.target === node.id).length > 0 &&
                          ` · depuis ${graph.edges
                            .filter((edge) => edge.target === node.id)
                            .map((edge) => edge.source)
                            .join(", ")}`}
                      </span>
                    </span>
                    {status ? <NodeStatusPill status={status} /> : nodeErrors ? <span className="text-xs font-semibold text-danger">{nodeErrors} problem{nodeErrors > 1 ? "s" : ""}</span> : null}
                    <Icon name={isSelected ? "chevronUp" : "chevronDown"} size={18} />
                  </button>
                  {isSelected && <div className="border-t border-line p-3">{inspector}</div>}
                </li>
              );
            })}
          </ol>
        )}
      </div>

      <section aria-labelledby={`${ids}-issues`} className="flex flex-col gap-2">
        <h2 id={`${ids}-issues`} className="text-lg font-semibold">
          Vérification
        </h2>
        {issues.length === 0 ? (
          <p className="flex items-center gap-2 text-sm text-success" data-testid="workflow-valid">
            <Icon name="check" size={18} />
            L&apos;automatisation est valide.
          </p>
        ) : (
          <ul aria-label="Problèmes" className="flex flex-col gap-1" data-testid="workflow-issues">
            {issues.map((item, index) => (
              <li key={`${item.code}-${item.node_id}-${item.edge_id}-${item.param}-${index}`} className="flex flex-wrap items-center gap-2 text-sm">
                <span className={item.severity === "error" ? "font-semibold text-danger" : "font-semibold text-warning"}>{item.severity === "error" ? "Erreur" : "Attention"}</span>
                <span>{item.message}</span>
                {item.node_id && graph.nodes.some((node) => node.id === item.node_id) && (
                  <Button variant="ghost" size="sm" onClick={() => setSelected(item.node_id)}>
                    Voir {item.node_id}
                  </Button>
                )}
              </li>
            ))}
          </ul>
        )}
      </section>

      <RunPanel
        service={service}
        workflow={saved}
        catalog={catalog}
        canRun={!hasErrors(issues) && errors.length === 0 && !nameError}
        needsInput={needsRunInput(graph)}
        images={images}
        prepare={save}
        onRunChange={setRun}
        onInvalid={reloadValidation}
      />
    </div>
  );
}
