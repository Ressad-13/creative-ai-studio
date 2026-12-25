"""Workflow graphs: the catalog of node types and the validation of a graph.

Pure functions, independent of HTTP, the database and Pillow.

A graph is ``{"nodes": [...], "edges": [...]}``. A node has an ``id``, a ``type``
(a key of ``NODE_TYPES``), a ``position`` (editor layout only) and ``params``.
An edge connects an output port of a node (``source``, ``source_port``) to an
input port of another (``target``, ``target_port``). Ports are typed (``image``
or ``text``): an edge must join ports of the same type, an input port accepts at
most one edge, a required input must be connected, and the graph must have no
cycle. Every node type here is executed for real (app/services/workflows_engine.py):
Pillow image operations, the media library, and the AI generation node, which is
only available when a generation engine is configured on the server.

Validation returns a list of issues instead of raising, so that an invalid graph
can be saved as a draft and the editor can show every problem at once. A run is
refused while the graph has an issue of severity ``error``.
"""

from __future__ import annotations

import re
import uuid
from dataclasses import dataclass, field
from typing import Any, Literal

PortType = Literal["image", "text"]
ParamKind = Literal["integer", "number", "enum", "text", "boolean", "media"]
Severity = Literal["error", "warning"]

NODE_ID = re.compile(r"^[a-z0-9][a-z0-9_-]{0,39}$")
MAX_NODES = 50
MAX_EDGES = 100
MAX_DIMENSION = 10_000
TEXT_MAX_LENGTH = 500
WATERMARK_MAX_LENGTH = 200
FILENAME_MAX_LENGTH = 200

AI_NODE = "ai_generate"
MEDIA_INPUT_NODE = "media_input"
OUTPUT_NODE = "output"


@dataclass(frozen=True)
class Port:
    name: str
    type: PortType
    label: str
    required: bool = True


@dataclass(frozen=True)
class Param:
    name: str
    kind: ParamKind
    label: str
    required: bool = False
    default: Any = None
    minimum: float | None = None
    maximum: float | None = None
    options: tuple[str, ...] = ()
    max_length: int | None = None
    help: str = ""


@dataclass(frozen=True)
class NodeType:
    type: str
    label: str
    category: Literal["input", "transform", "adjust", "ai", "output"]
    description: str
    inputs: tuple[Port, ...] = ()
    outputs: tuple[Port, ...] = ()
    params: tuple[Param, ...] = ()
    # Needs a generation engine configured on the server.
    requires_engine: bool = False

    def input(self, name: str) -> Port | None:
        return next((port for port in self.inputs if port.name == name), None)

    def output(self, name: str) -> Port | None:
        return next((port for port in self.outputs if port.name == name), None)

    def param(self, name: str) -> Param | None:
        return next((param for param in self.params if param.name == name), None)


IMAGE_IN = Port("image", "image", "Image")
IMAGE_OUT = Port("image", "image", "Image")
POSITIONS = ("top_left", "top_right", "bottom_left", "bottom_right", "center")

NODE_TYPES: dict[str, NodeType] = {
    node.type: node
    for node in (
        NodeType(
            MEDIA_INPUT_NODE,
            "Image de la bibliothèque",
            "input",
            (
                "Une image prête de ta bibliothèque (JPEG, PNG, WebP ou TIFF). Sans image choisie, "
                "elle utilise l'image donnée à l'exécution (par exemple le média importé d'une "
                "automatisation)."
            ),
            outputs=(IMAGE_OUT,),
            params=(
                Param(
                    "media_id",
                    "media",
                    "Image",
                    help="Laisse vide pour utiliser l'image donnée à chaque exécution.",
                ),
            ),
        ),
        NodeType(
            "text",
            "Texte",
            "input",
            "Un texte fixe, pour un filigrane ou une description de génération.",
            outputs=(Port("text", "text", "Texte"),),
            params=(Param("text", "text", "Texte", required=True, max_length=TEXT_MAX_LENGTH),),
        ),
        NodeType(
            "resize",
            "Redimensionner",
            "transform",
            (
                "Redimensionne l'image. Avec une seule dimension, ou en mode fit, les proportions "
                "sont gardées."
            ),
            inputs=(IMAGE_IN,),
            outputs=(IMAGE_OUT,),
            params=(
                Param("width", "integer", "Largeur (px)", minimum=1, maximum=MAX_DIMENSION),
                Param("height", "integer", "Hauteur (px)", minimum=1, maximum=MAX_DIMENSION),
                Param(
                    "mode",
                    "enum",
                    "Mode",
                    default="fit",
                    options=("fit", "exact"),
                    help=(
                        "fit : dans largeur × hauteur, proportions gardées. exact : les deux "
                        "tailles."
                    ),
                ),
            ),
        ),
        NodeType(
            "crop",
            "Recadrer",
            "transform",
            "Garde un rectangle de l'image, en pixels depuis son coin supérieur gauche.",
            inputs=(IMAGE_IN,),
            outputs=(IMAGE_OUT,),
            params=(
                Param(
                    "left", "integer", ("Gauche (px)"), default=0, minimum=0, maximum=MAX_DIMENSION
                ),
                Param("top", "integer", "Haut (px)", default=0, minimum=0, maximum=MAX_DIMENSION),
                Param(
                    "width",
                    "integer",
                    "Largeur (px)",
                    required=True,
                    minimum=1,
                    maximum=MAX_DIMENSION,
                ),
                Param(
                    "height",
                    "integer",
                    "Hauteur (px)",
                    required=True,
                    minimum=1,
                    maximum=MAX_DIMENSION,
                ),
            ),
        ),
        NodeType(
            "rotate",
            "Rotation",
            "transform",
            (
                "Tourne l'image dans le sens inverse des aiguilles d'une montre. Les multiples de "
                "90° sont sans perte."
            ),
            inputs=(IMAGE_IN,),
            outputs=(IMAGE_OUT,),
            params=(
                Param("angle", "number", "Angle (°)", default=90, minimum=-360, maximum=360),
                Param(
                    "expand",
                    "boolean",
                    "Agrandir pour tout garder",
                    default=True,
                    help="Autres angles : agrandit le canevas pour qu'aucun coin ne soit coupé.",
                ),
            ),
        ),
        NodeType(
            "convert",
            "Convertir le format",
            "transform",
            "Encode l'image en JPEG, PNG ou WebP (le format des étapes suivantes et des sorties).",
            inputs=(IMAGE_IN,),
            outputs=(IMAGE_OUT,),
            params=(
                Param(
                    "format",
                    "enum",
                    "Format",
                    required=True,
                    default="jpeg",
                    options=("jpeg", "png", "webp"),
                ),
                Param(
                    "quality",
                    "integer",
                    "Qualité",
                    default=90,
                    minimum=1,
                    maximum=100,
                    help="JPEG et WebP seulement.",
                ),
            ),
        ),
        NodeType(
            "adjust",
            "Luminosité, contraste, saturation",
            "adjust",
            "Réglages simples ; 1 laisse l'image inchangée.",
            inputs=(IMAGE_IN,),
            outputs=(IMAGE_OUT,),
            params=(
                Param("brightness", "number", "Luminosité", default=1, minimum=0, maximum=3),
                Param("contrast", "number", "Contraste", default=1, minimum=0, maximum=3),
                Param("saturation", "number", "Saturation", default=1, minimum=0, maximum=3),
            ),
        ),
        NodeType(
            "watermark",
            "Filigrane texte",
            "adjust",
            "Écrit un texte sur l'image. Une entrée de texte reliée remplace le paramètre texte.",
            inputs=(IMAGE_IN, Port("text", "text", "Texte", required=False)),
            outputs=(IMAGE_OUT,),
            params=(
                Param("text", "text", "Texte", max_length=WATERMARK_MAX_LENGTH),
                Param("position", "enum", "Position", default="bottom_right", options=POSITIONS),
                Param("opacity", "integer", "Opacité (%)", default=60, minimum=0, maximum=100),
                Param(
                    "size",
                    "integer",
                    "Taille du texte (% de l'image)",
                    default=5,
                    minimum=1,
                    maximum=50,
                ),
                Param("color", "enum", "Couleur", default="white", options=("white", "black")),
            ),
        ),
        NodeType(
            AI_NODE,
            "Génération IA",
            "ai",
            (
                "Génère une image à partir d'une description (et d'une image de référence "
                "facultative) avec le moteur configuré sur le serveur. Indisponible tant qu'aucun "
                "moteur n'est configuré."
            ),
            inputs=(
                Port("prompt", "text", ("Description")),
                Port("image", "image", "Référence", False),
            ),
            outputs=(IMAGE_OUT,),
            requires_engine=True,
        ),
        NodeType(
            OUTPUT_NODE,
            "Enregistrer dans la bibliothèque",
            "output",
            (
                "Enregistre l'image comme nouveau média de ta bibliothèque. L'original n'est "
                "jamais modifié."
            ),
            inputs=(IMAGE_IN,),
            params=(
                Param(
                    "filename",
                    "text",
                    "Nom du fichier",
                    max_length=FILENAME_MAX_LENGTH,
                    help="Sans extension ; le format la donne.",
                ),
            ),
        ),
    )
}


@dataclass(frozen=True)
class Issue:
    code: str
    message: str
    severity: Severity = "error"
    node_id: str | None = None
    edge_id: str | None = None
    param: str | None = None

    def as_dict(self) -> dict[str, Any]:
        return {
            "code": self.code,
            "message": self.message,
            "severity": self.severity,
            "node_id": self.node_id,
            "edge_id": self.edge_id,
            "param": self.param,
        }


@dataclass
class Validation:
    issues: list[Issue] = field(default_factory=list)
    # Execution order of the nodes that lead to an output (when acyclic).
    order: list[str] = field(default_factory=list)

    @property
    def valid(self) -> bool:
        return not any(issue.severity == "error" for issue in self.issues)

    def add(self, code: str, message: str, **where: Any) -> None:
        self.issues.append(Issue(code, message, **where))


def _check_param(param: Param, value: Any) -> str | None:
    """Why ``value`` is not acceptable for ``param``, or None."""
    if param.kind == "boolean":
        return None if isinstance(value, bool) else "doit être vrai ou faux"
    if param.kind in ("integer", "number"):
        if isinstance(value, bool) or not isinstance(value, int | float):
            return "doit être un nombre"
        if param.kind == "integer" and not float(value).is_integer():
            return "doit être un nombre entier"
        if value != value or value in (float("inf"), float("-inf")):  # NaN, infinity
            return "doit être un nombre fini"
        if param.minimum is not None and value < param.minimum:
            return f"doit valoir au moins {param.minimum:g}"
        if param.maximum is not None and value > param.maximum:
            return f"doit valoir au plus {param.maximum:g}"
        return None
    if param.kind == "enum":
        return (
            None
            if value in param.options
            else ("doit être l'une des valeurs ") + ", ".join(param.options)
        )
    if param.kind == "media":
        try:
            uuid.UUID(str(value))
        except ValueError:
            return "doit être un identifiant de média"
        return None if isinstance(value, str) else "doit être un identifiant de média"
    if not isinstance(value, str):
        return "doit être un texte"
    if param.max_length is not None and len(value) > param.max_length:
        return f"doit faire au plus {param.max_length} caractères"
    return None


def resolved_params(node_type: NodeType, params: dict[str, Any]) -> dict[str, Any]:
    """The node's parameters with the defaults of the missing ones (None if no default)."""
    values = {param.name: param.default for param in node_type.params}
    for name, value in params.items():
        if node_type.param(name) is not None and value is not None and value != "":
            values[name] = value
    return values


def _is_blank(value: Any) -> bool:
    return value is None or (isinstance(value, str) and value.strip() == "")


def _check_node(validation: Validation, node: dict[str, Any], node_type: NodeType) -> None:
    node_id = node["id"]
    params = node.get("params") or {}
    if not isinstance(params, dict):
        validation.add("invalid_param", "Les paramètres doivent être un objet.", node_id=node_id)
        return
    for name, value in params.items():
        param = node_type.param(name)
        if param is None:
            validation.add(
                "unknown_param", f"Paramètre inconnu {name!r}.", node_id=node_id, param=name
            )
            continue
        if _is_blank(value):
            continue
        problem = _check_param(param, value)
        if problem:
            validation.add(
                "invalid_param", f"{param.label} {problem}.", node_id=node_id, param=name
            )
    for param in node_type.params:
        if param.required and _is_blank(params.get(param.name)) and param.default is None:
            validation.add(
                "missing_param",
                (f"{param.label} est obligatoire."),
                node_id=node_id,
                param=param.name,
            )
    if (
        node_type.type == "resize"
        and _is_blank(params.get("width"))
        and _is_blank(params.get("height"))
    ):
        validation.add(
            "missing_param",
            ("Indique une largeur, une hauteur ou les deux."),
            node_id=node_id,
            param="width",
        )
    if (
        node_type.type == "resize"
        and params.get("mode") == "exact"
        and (_is_blank(params.get("width")) or _is_blank(params.get("height")))
    ):
        validation.add(
            "missing_param",
            "Le mode exact demande une largeur et une hauteur.",
            node_id=node_id,
            param="height" if _is_blank(params.get("height")) else "width",
        )


def _find_cycle_nodes(node_ids: list[str], successors: dict[str, list[str]]) -> list[str]:
    """Nodes on a cycle (or between two cycles): what remains after peeling, from both
    ends, every node without a remaining predecessor or successor (Kahn)."""
    remaining = set(node_ids)
    changed = True
    while changed:
        changed = False
        for node_id in list(remaining):
            has_pred = any(node_id in successors[o] for o in remaining if o != node_id) or (
                node_id in successors[node_id]
            )
            has_succ = any(t in remaining for t in successors[node_id])
            if not has_pred or not has_succ:
                remaining.discard(node_id)
                changed = True
    return [node_id for node_id in node_ids if node_id in remaining]


def topological_order(node_ids: list[str], successors: dict[str, list[str]]) -> list[str]:
    """Kahn's order; ties keep the order of ``node_ids`` (deterministic)."""
    indegree = {node_id: 0 for node_id in node_ids}
    for source in node_ids:
        for target in successors[source]:
            indegree[target] += 1
    rank = {node_id: index for index, node_id in enumerate(node_ids)}
    ready = sorted((n for n in node_ids if indegree[n] == 0), key=rank.__getitem__)
    order: list[str] = []
    while ready:
        current = ready.pop(0)
        order.append(current)
        for target in successors[current]:
            indegree[target] -= 1
            if indegree[target] == 0:
                ready.append(target)
                ready.sort(key=rank.__getitem__)
    return order


def validate_graph(
    graph: dict[str, Any], *, engine_available: bool, trigger: str = "manual"
) -> Validation:
    """Every problem of ``graph``; ``order`` is set when it has no cycle."""
    validation = Validation()
    nodes = graph.get("nodes") or []
    edges = graph.get("edges") or []
    if len(nodes) > MAX_NODES:
        validation.add("too_many_nodes", f"Une automatisation a au maximum {MAX_NODES} étapes.")
    if len(edges) > MAX_EDGES:
        validation.add("too_many_edges", f"Une automatisation a au maximum {MAX_EDGES} liens.")

    by_id: dict[str, dict[str, Any]] = {}
    for node in nodes:
        node_id = node.get("id")
        if not isinstance(node_id, str) or not NODE_ID.match(node_id):
            validation.add("invalid_node_id", "Une étape a un identifiant invalide.")
            continue
        if node_id in by_id:
            validation.add(
                "duplicate_node_id", ("Deux étapes ont le même identifiant."), node_id=node_id
            )
            continue
        by_id[node_id] = node
        node_type = NODE_TYPES.get(node.get("type"))
        if node_type is None:
            validation.add("unknown_node_type", "Type d'étape inconnu.", node_id=node_id)
            continue
        if node_type.requires_engine and not engine_available:
            validation.add(
                "node_unavailable",
                (
                    f"{node_type.label} n'est pas disponible : aucun moteur de génération n'est "
                    "configuré sur ce serveur."
                ),
                node_id=node_id,
            )
        _check_node(validation, node, node_type)

    node_ids = list(by_id)
    successors: dict[str, list[str]] = {node_id: [] for node_id in node_ids}
    predecessors: dict[str, list[str]] = {node_id: [] for node_id in node_ids}
    connected: dict[tuple[str, str], str] = {}
    edge_ids: set[str] = set()
    for edge in edges:
        edge_id = edge.get("id")
        if not isinstance(edge_id, str) or not NODE_ID.match(edge_id):
            validation.add("invalid_edge_id", "Un lien a un identifiant invalide.")
            continue
        if edge_id in edge_ids:
            validation.add(
                "duplicate_edge_id", "Deux liens ont le même identifiant.", edge_id=edge_id
            )
            continue
        edge_ids.add(edge_id)
        source, target = edge.get("source"), edge.get("target")
        if source not in by_id or target not in by_id:
            validation.add(
                "unknown_node", "Un lien renvoie à une étape qui n'existe pas.", edge_id=edge_id
            )
            continue
        if source == target:
            validation.add(
                "cycle",
                ("Une étape ne peut pas être reliée à elle-même."),
                edge_id=edge_id,
                node_id=source,
            )
            continue
        source_type = NODE_TYPES.get(by_id[source].get("type"))
        target_type = NODE_TYPES.get(by_id[target].get("type"))
        if source_type is None or target_type is None:
            continue  # already reported as unknown_node_type
        out_port = source_type.output(str(edge.get("source_port")))
        in_port = target_type.input(str(edge.get("target_port")))
        if out_port is None or in_port is None:
            validation.add(
                "unknown_port",
                "Un lien utilise un point de connexion qui n'existe pas.",
                edge_id=edge_id,
                node_id=source if out_port is None else target,
            )
            continue
        if out_port.type != in_port.type:
            validation.add(
                "incompatible_ports",
                f"Une sortie {out_port.type} ne peut pas être reliée à une entrée {in_port.type}.",
                edge_id=edge_id,
                node_id=target,
            )
            continue
        key = (target, in_port.name)
        if key in connected:
            validation.add(
                "input_already_connected",
                f"L'entrée {in_port.label.lower()} a déjà un lien.",
                edge_id=edge_id,
                node_id=target,
            )
            continue
        connected[key] = source
        successors[source].append(target)
        predecessors[target].append(source)

    for node_id, node in by_id.items():
        node_type = NODE_TYPES.get(node.get("type"))
        if node_type is None:
            continue
        for port in node_type.inputs:
            if port.required and (node_id, port.name) not in connected:
                validation.add(
                    "missing_input",
                    f"L'entrée {port.label.lower()} doit être reliée.",
                    node_id=node_id,
                )
        if node_type.type == "watermark":
            params = node.get("params") or {}
            if (node_id, "text") not in connected and _is_blank(
                params.get("text") if isinstance(params, dict) else None
            ):
                validation.add(
                    "missing_param",
                    "Écris un texte ou relie une entrée de texte.",
                    node_id=node_id,
                    param="text",
                )

    cyclic = _find_cycle_nodes(node_ids, successors)
    for node_id in cyclic:
        validation.add(
            "cycle",
            ("Cette étape fait partie d'une boucle : les liens ne doivent pas boucler."),
            node_id=node_id,
        )

    outputs = [n for n, node in by_id.items() if node.get("type") == OUTPUT_NODE]
    if not outputs:
        validation.add(
            "no_output",
            (
                "Ajoute une étape « Enregistrer dans la bibliothèque » : sinon rien ne serait "
                "enregistré."
            ),
        )

    if trigger == "media_import" and not any(
        node.get("type") == MEDIA_INPUT_NODE
        and _is_blank((node.get("params") or {}).get("media_id"))
        for node in by_id.values()
    ):
        validation.add(
            "trigger_input_missing",
            (
                "Une automatisation à l'import demande une étape « Image de la bibliothèque » sans "
                "image choisie : elle reçoit l'image importée."
            ),
        )

    if not cyclic:
        # Only the ancestors of an output are executed; the other nodes are skipped.
        useful: set[str] = set()
        stack = list(outputs)
        while stack:
            current = stack.pop()
            if current in useful:
                continue
            useful.add(current)
            stack.extend(predecessors[current])
        for node_id in node_ids:
            if node_id not in useful and outputs:
                validation.add(
                    "unused_node",
                    (
                        "Cette étape ne mène à aucune étape « Enregistrer dans la bibliothèque » : "
                        "elle sera ignorée."
                    ),
                    severity="warning",
                    node_id=node_id,
                )
        validation.order = [n for n in topological_order(node_ids, successors) if n in useful]
    return validation


def inputs_of(graph: dict[str, Any], node_id: str) -> dict[str, tuple[str, str]]:
    """{input port: (source node, source port)} of a node in a valid graph."""
    return {
        str(edge["target_port"]): (str(edge["source"]), str(edge["source_port"]))
        for edge in graph.get("edges") or []
        if edge.get("target") == node_id
    }


def catalog(engine_available: bool) -> list[dict[str, Any]]:
    """The node types, as the API describes them."""
    return [
        {
            "type": node.type,
            "label": node.label,
            "category": node.category,
            "description": node.description,
            "inputs": [
                {"name": p.name, "type": p.type, "label": p.label, "required": p.required}
                for p in node.inputs
            ],
            "outputs": [
                {"name": p.name, "type": p.type, "label": p.label, "required": p.required}
                for p in node.outputs
            ],
            "params": [
                {
                    "name": p.name,
                    "kind": p.kind,
                    "label": p.label,
                    "required": p.required,
                    "default": p.default,
                    "minimum": p.minimum,
                    "maximum": p.maximum,
                    "options": list(p.options),
                    "max_length": p.max_length,
                    "help": p.help,
                }
                for p in node.params
            ],
            "available": engine_available or not node.requires_engine,
            "unavailable_reason": (
                None
                if engine_available or not node.requires_engine
                else "Aucun moteur de génération n'est configuré sur ce serveur."
            ),
        }
        for node in NODE_TYPES.values()
    ]
