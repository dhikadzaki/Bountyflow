import test from "node:test";
import assert from "node:assert/strict";
import { validateGraph } from "../src/lib/graph";
import { BUILTIN_MAP } from "../src/lib/catalog";
import { ScopeGuard } from "../src/lib/scope";

function node(id: string, nodeType: string, allow = "") {
  return {
    id,
    type: "workflow",
    position: { x: 0, y: 0 },
    data: { nodeType, params: allow ? { allow } : {} },
  };
}

test("Invalid workflow with no nodes is rejected", () => {
  const result = validateGraph({ nodes: [], edges: [] }, (type) => BUILTIN_MAP.get(type));
  assert.equal(result.ok, false);
  assert.match(result.errors.join(" "), /no nodes/i);
});

test("Workflow cycle is rejected", () => {
  const nodes = [node("a", "start"), node("b", "target-input")];
  const graph = {
    nodes,
    edges: [
      { id: "e1", source: "a", target: "b", sourceHandle: null, targetHandle: null },
      { id: "e2", source: "b", target: "a", sourceHandle: null, targetHandle: null },
    ],
  };
  const result = validateGraph(graph, (type) => BUILTIN_MAP.get(type));
  assert.equal(result.ok, false);
  assert.match(result.errors.join(" "), /cycle/i);
});

test("Network workflow requires Scope Guard and Target Input", () => {
  const nodes = [node("start", "start"), node("http", "httpx")];
  const graph = {
    nodes,
    edges: [{ id: "e1", source: "start", target: "http", sourceHandle: null, targetHandle: null }],
  };
  const result = validateGraph(graph, (type) => BUILTIN_MAP.get(type));
  assert.equal(result.ok, false);
  assert.match(result.errors.join(" "), /Scope Guard/i);
  assert.match(result.errors.join(" "), /Target Input/i);
});

test("Empty scope allowlist denies target", () => {
  const scope = new ScopeGuard([], []);
  assert.equal(scope.check("example.com").allowed, false);
});

test("Denied scope takes precedence over allowlist", () => {
  const scope = new ScopeGuard(["*.example.com"], ["admin.example.com"]);
  assert.equal(scope.check("admin.example.com").allowed, false);
  assert.equal(scope.check("www.example.com").allowed, true);
});
