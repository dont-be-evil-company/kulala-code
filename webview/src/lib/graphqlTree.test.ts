import assert from "node:assert/strict";
import { buildGraphQLTree, expandNode, materializeOpen } from "./graphqlTree.ts";
import type { GraphQLExplorerSchema, GraphQLViewState } from "../../../shared/graphql-view.ts";

const schema: GraphQLExplorerSchema = {
  queryType: "Query",
  types: {
    Query: {
      kind: "OBJECT",
      fields: [
        {
          name: "node",
          type: "Node",
          typeName: "Node",
          isLeaf: false,
          args: [],
        },
      ],
    },
    Node: {
      kind: "INTERFACE",
      possibleTypes: ["Product"],
      fields: [
        {
          name: "id",
          type: "ID",
          typeName: "ID",
          isLeaf: true,
          args: [],
        },
        {
          name: "node",
          type: "Node",
          typeName: "Node",
          isLeaf: false,
          args: [],
        },
      ],
    },
    Product: {
      kind: "OBJECT",
      fields: [
        {
          name: "title",
          type: "String",
          typeName: "String",
          isLeaf: true,
          args: [{ name: "locale", type: "String", typeName: "String", required: false, isLeaf: true }],
        },
      ],
    },
  },
};

function state(checked: string[] = []): GraphQLViewState {
  return {
    theme: "dark",
    operation: "query",
    patchable: true,
    schema,
    checkedFields: checked,
    checkedArgs: [],
    argValues: {},
  };
}

const tree = buildGraphQLTree(state(), "");
const query = tree[0];
assert.equal(query?.name, "Query");
assert.equal(query?.children.length, 1);
const nodeField = query?.children[0];
assert.equal(nodeField?.name, "node");
assert.ok(nodeField?.pending, "nested type stays unloaded");
assert.equal(nodeField?.children.length, 0);

const view = state();
expandNode(nodeField!, view);
assert.equal(nodeField?.pending, undefined);
assert.ok(nodeField?.children.some((child) => child.name === "id"));
assert.ok(nodeField?.children.some((child) => child.kind === "fragment"));
const nested = nodeField?.children.find((child) => child.name === "node");
assert.equal(nested?.pending, undefined);

const selected = buildGraphQLTree(state(["node.on:Product.title"]), "");
const selectedField = selected[0]?.children[0];
assert.equal(selectedField?.pending, undefined, "checked path is loaded");
const fragment = selectedField?.children.find((child) => child.kind === "fragment");
assert.ok(fragment?.children.some((child) => child.name === "title"));

const open: Record<string, boolean> = {};
const fresh = buildGraphQLTree(state(), "");
const closed = fresh[0]?.children[0];
assert.ok(closed?.pending);
open[closed!.id] = false;
materializeOpen(fresh, state(), open);
assert.equal(closed?.pending, undefined);

const found = buildGraphQLTree(state(), "title");
const match = found[0]?.children[0]?.children.find((child) => child.kind === "fragment");
assert.ok(match?.children.some((child) => child.name === "title"));

console.log("graphql tree ok");
