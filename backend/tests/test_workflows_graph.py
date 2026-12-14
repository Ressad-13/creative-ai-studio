"""Validation of workflow graphs (pure): ports, types, cycles, parameters, order."""

from __future__ import annotations

from app.services.workflows_graph import NODE_TYPES, catalog, topological_order, validate_graph

MEDIA = "00000000-0000-4000-8000-000000000001"


def node(node_id: str, type_: str, **params) -> dict:
    return {"id": node_id, "type": type_, "position": {"x": 0, "y": 0}, "params": params}


def edge(edge_id: str, source: str, target: str, source_port="image", target_port="image"):
    return {
        "id": edge_id,
        "source": source,
        "source_port": source_port,
        "target": target,
        "target_port": target_port,
    }


def chain() -> dict:
    return {
        "nodes": [
            node("out", "output"),
            node("in", "media_input", media_id=MEDIA),
            node("small", "resize", width=100),
        ],
        "edges": [edge("e1", "in", "small"), edge("e2", "small", "out")],
    }


def codes(validation) -> list[str]:
    return [issue.code for issue in validation.issues]


def test_a_simple_chain_is_valid_and_ordered_topologically():
    validation = validate_graph(chain(), engine_available=False)
    assert validation.valid, validation.issues
    assert validation.order == ["in", "small", "out"]


def test_incompatible_port_types_are_refused():
    graph = {
        "nodes": [
            node("t", "text", text="hello"),
            node("r", "resize", width=10),
            node("o", "output"),
        ],
        "edges": [edge("e1", "t", "r", source_port="text"), edge("e2", "r", "o")],
    }
    validation = validate_graph(graph, engine_available=False)
    assert "incompatible_ports" in codes(validation)
    assert "missing_input" in codes(validation)
    assert not validation.valid


def test_cycles_are_refused():
    graph = {
        "nodes": [
            node("a", "resize", width=10),
            node("b", "rotate"),
            node("o", "output"),
        ],
        "edges": [edge("e1", "a", "b"), edge("e2", "b", "o"), edge("e3", "b", "a")],
    }
    validation = validate_graph(graph, engine_available=False)
    cycle_nodes = {i.node_id for i in validation.issues if i.code == "cycle"}
    assert cycle_nodes == {"a", "b"}
    assert validation.order == []
    self_loop = {
        "nodes": [node("a", "rotate"), node("o", "output")],
        "edges": [edge("e", "a", "a")],
    }
    assert "cycle" in codes(validate_graph(self_loop, engine_available=False))


def test_one_connection_per_input_and_known_ports_only():
    graph = chain()
    graph["nodes"].append(node("in2", "media_input", media_id=MEDIA))
    graph["edges"].append(edge("e3", "in2", "small"))
    graph["edges"].append(edge("e4", "in2", "out", target_port="nope"))
    validation = validate_graph(graph, engine_available=False)
    assert "input_already_connected" in codes(validation)
    assert "unknown_port" in codes(validation)


def test_parameters_are_checked_against_the_node_type():
    graph = chain()
    graph["nodes"][2]["params"] = {"width": 0, "mode": "stretch", "colour": 1}
    validation = validate_graph(graph, engine_available=False)
    issues = {(i.code, i.param) for i in validation.issues}
    assert ("invalid_param", "width") in issues
    assert ("invalid_param", "mode") in issues
    assert ("unknown_param", "colour") in issues
    graph["nodes"][2]["params"] = {}
    assert ("missing_param", "width") in {
        (i.code, i.param) for i in validate_graph(graph, engine_available=False).issues
    }
    graph["nodes"][2]["params"] = {"width": 10.5}
    assert "invalid_param" in codes(validate_graph(graph, engine_available=False))
    graph["nodes"][2]["params"] = {"width": True}
    assert "invalid_param" in codes(validate_graph(graph, engine_available=False))


def test_watermark_needs_a_text_or_a_text_input():
    graph = {
        "nodes": [
            node("in", "media_input", media_id=MEDIA),
            node("w", "watermark"),
            node("o", "output"),
        ],
        "edges": [edge("e1", "in", "w"), edge("e2", "w", "o")],
    }
    assert "missing_param" in codes(validate_graph(graph, engine_available=False))
    graph["nodes"].append(node("t", "text", text="© me"))
    graph["edges"].append(edge("e3", "t", "w", source_port="text", target_port="text"))
    assert validate_graph(graph, engine_available=False).valid


def test_the_ai_node_is_unavailable_without_an_engine():
    graph = {
        "nodes": [
            node("t", "text", text="a lighthouse"),
            node("g", "ai_generate"),
            node("o", "output"),
        ],
        "edges": [
            edge("e1", "t", "g", source_port="text", target_port="prompt"),
            edge("e2", "g", "o"),
        ],
    }
    without = validate_graph(graph, engine_available=False)
    assert [i.code for i in without.issues] == ["node_unavailable"]
    assert validate_graph(graph, engine_available=True).valid
    entries = {entry["type"]: entry for entry in catalog(False)}
    assert entries["ai_generate"]["available"] is False
    assert entries["ai_generate"]["unavailable_reason"]
    assert all(entries[t]["available"] for t in NODE_TYPES if t != "ai_generate")


def test_nodes_not_leading_to_an_output_are_skipped_with_a_warning():
    graph = chain()
    graph["nodes"].append(node("lonely", "rotate"))
    graph["edges"].append(edge("e3", "in", "lonely"))
    validation = validate_graph(graph, engine_available=False)
    assert validation.valid
    assert [(i.code, i.severity, i.node_id) for i in validation.issues] == [
        ("unused_node", "warning", "lonely")
    ]
    assert "lonely" not in validation.order


def test_an_output_is_required_and_ids_are_unique():
    graph = {"nodes": [node("a", "rotate"), node("a", "rotate"), node("B!", "rotate")], "edges": []}
    found = codes(validate_graph(graph, engine_available=False))
    assert {"no_output", "duplicate_node_id", "invalid_node_id"} <= set(found)
    unknown = {"nodes": [node("x", "teleport"), node("o", "output")], "edges": []}
    assert "unknown_node_type" in codes(validate_graph(unknown, engine_available=False))


def test_an_import_automation_needs_an_open_media_input():
    assert "trigger_input_missing" in codes(
        validate_graph(chain(), engine_available=False, trigger="media_import")
    )
    graph = chain()
    graph["nodes"][1]["params"] = {}
    assert validate_graph(graph, engine_available=False, trigger="media_import").valid


def test_topological_order_is_deterministic():
    successors = {"c": [], "a": ["c"], "b": ["c"]}
    assert topological_order(["c", "b", "a"], successors) == ["b", "a", "c"]
