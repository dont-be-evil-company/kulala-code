import type {
  GraphQLExplorerSchema,
  GraphQLOperationKind,
  GraphQLViewState,
} from "../../../shared/graphql-view";

/** Nested type to load the next time this row is opened. */
type PendingExpand = {
  typeName: string;
  path: string[];
  ancestors: Set<string>;
  operation: GraphQLOperationKind;
  possibleTypes?: string[];
};

export type GraphQLTreeNode = {
  id: string;
  kind: "root" | "field" | "arg" | "fragment";
  name: string;
  path: string[];
  operation: GraphQLOperationKind;
  type?: string;
  typeName?: string;
  description?: string;
  checked?: boolean;
  required?: boolean;
  options?: string[];
  value?: string;
  argName?: string;
  children: GraphQLTreeNode[];
  pending?: PendingExpand;
};

type Selection = {
  checkedFields: Set<string>;
  checkedArgs: Set<string>;
  argValues: Record<string, string>;
};

function stringSet(list: string[] | undefined): Set<string> {
  return new Set(list ?? []);
}

function selectionOf(state: GraphQLViewState): Selection {
  return {
    checkedFields: stringSet(state.checkedFields),
    checkedArgs: stringSet(state.checkedArgs),
    argValues: state.argValues ?? {},
  };
}

function withType(ancestors: Set<string>, typeName: string | undefined): Set<string> {
  const next = new Set(ancestors);
  if (typeName) next.add(typeName);
  return next;
}

function argNode(
  arg: {
    name: string;
    description?: string;
    type: string;
    typeName: string;
    required: boolean;
    options?: string[];
  },
  fieldPath: string[],
  argKey: string,
  operation: GraphQLOperationKind,
  selection: Selection,
): GraphQLTreeNode {
  return {
    id: `arg:${argKey}`,
    kind: "arg",
    name: arg.name,
    path: fieldPath,
    operation,
    type: arg.type,
    typeName: arg.typeName,
    description: arg.description,
    checked: selection.checkedArgs.has(argKey),
    required: arg.required,
    options: arg.options,
    value: selection.argValues[argKey],
    argName: arg.name,
    children: [],
  };
}

function fragmentNode(
  possibleName: string,
  fieldPath: string[],
  ancestors: Set<string>,
  operation: GraphQLOperationKind,
  selection: Selection,
): GraphQLTreeNode {
  const fragmentPath = [...fieldPath, `on:${possibleName}`];
  const fragmentKey = fragmentPath.join(".");
  return {
    id: fragmentKey,
    kind: "fragment",
    name: `... on ${possibleName}`,
    path: fragmentPath,
    operation,
    typeName: possibleName,
    checked: selection.checkedFields.has(fragmentKey),
    children: [],
    pending: {
      typeName: possibleName,
      path: fragmentPath,
      ancestors,
      operation,
    },
  };
}

/** One level of a type. Nested return types stay pending until the row is opened. */
function fieldsOf(
  schema: GraphQLExplorerSchema,
  typeName: string | undefined,
  path: string[],
  ancestors: Set<string>,
  operation: GraphQLOperationKind,
  selection: Selection,
): GraphQLTreeNode[] {
  if (!typeName || ancestors.has(typeName)) return [];
  const typeDef = schema.types[typeName];
  if (!typeDef?.fields?.length) return [];
  const childAncestors = withType(ancestors, typeName);
  const nodes: GraphQLTreeNode[] = [];
  for (const field of typeDef.fields) {
    if (field.name === "__typename") continue;
    const fieldPath = [...path, field.name];
    const key = fieldPath.join(".");
    const children: GraphQLTreeNode[] = [];
    for (const arg of field.args ?? []) {
      children.push(argNode(arg, fieldPath, `${key}.${arg.name}`, operation, selection));
    }
    let pending: PendingExpand | undefined;
    if (field.isLeaf !== true && field.typeName && !childAncestors.has(field.typeName)) {
      pending = {
        typeName: field.typeName,
        path: fieldPath,
        ancestors: childAncestors,
        operation,
        possibleTypes: schema.types[field.typeName]?.possibleTypes,
      };
    }
    nodes.push({
      id: key,
      kind: "field",
      name: field.name,
      path: fieldPath,
      operation,
      type: field.type,
      typeName: field.typeName,
      description: field.description,
      checked: selection.checkedFields.has(key),
      children,
      pending,
    });
  }
  return nodes;
}

export function foldable(node: GraphQLTreeNode): boolean {
  return node.pending !== undefined || node.children.length > 0;
}

/** Fill a pending row with the next type's fields and inline fragments. */
export function expandNode(node: GraphQLTreeNode, state: GraphQLViewState): void {
  const pending = node.pending;
  if (!pending) return;
  node.pending = undefined;
  const selection = selectionOf(state);
  node.children.push(
    ...fieldsOf(
      state.schema,
      pending.typeName,
      pending.path,
      pending.ancestors,
      pending.operation,
      selection,
    ),
  );
  for (const possibleName of pending.possibleTypes ?? []) {
    if (!possibleName) continue;
    node.children.push(
      fragmentNode(possibleName, pending.path, pending.ancestors, pending.operation, selection),
    );
  }
}

function hasCheckedDescendant(id: string, checked: Set<string>): boolean {
  if (id.startsWith("root:") || id.startsWith("arg:")) return false;
  const prefix = `${id}.`;
  for (const key of checked) {
    if (key === id || key.startsWith(prefix)) return true;
  }
  return false;
}

function materializeChecked(nodes: GraphQLTreeNode[], state: GraphQLViewState): void {
  const checked = stringSet(state.checkedFields);
  const walk = (list: GraphQLTreeNode[]) => {
    for (const node of list) {
      if (node.pending && hasCheckedDescendant(node.id, checked)) expandNode(node, state);
      walk(node.children);
    }
  };
  walk(nodes);
}

/** Load levels the user has already opened, and nothing deeper. */
export function materializeOpen(
  nodes: GraphQLTreeNode[],
  state: GraphQLViewState,
  open: Record<string, boolean>,
): void {
  for (const node of nodes) {
    if (node.pending && open[node.id] === false) expandNode(node, state);
    materializeOpen(node.children, state, open);
  }
}

function matches(filter: string, name?: string, description?: string, type?: string): boolean {
  const needle = filter.toLowerCase();
  return [name, description, type].some((text) => text?.toLowerCase().includes(needle));
}

type SchemaEdge = { from: string; field: string; fragment?: string };

/** First path from a root to each type that contains a match. Each type is entered once. */
function firstPaths(
  schema: GraphQLExplorerSchema,
  filter: string,
): { parent: Map<string, SchemaEdge>; keep: Set<string> } {
  const visited = new Set<string>();
  const parent = new Map<string, SchemaEdge>();
  const queue: string[] = [];
  for (const rootName of [schema.queryType, schema.mutationType, schema.subscriptionType]) {
    if (rootName && !visited.has(rootName)) {
      visited.add(rootName);
      queue.push(rootName);
    }
  }
  const matching = new Set<string>();
  let head = 0;
  while (head < queue.length) {
    const typeName = queue[head++]!;
    const typeDef = schema.types[typeName];
    for (const field of typeDef?.fields ?? []) {
      if (field.name === "__typename") continue;
      if (
        matches(filter, field.name, field.description, field.type) ||
        (field.args ?? []).some((arg) => matches(filter, arg.name, arg.description, arg.type))
      ) {
        matching.add(typeName);
      }
      if (field.isLeaf === true || !field.typeName || visited.has(field.typeName)) {
        const possible = schema.types[field.typeName]?.possibleTypes ?? [];
        for (const possibleName of possible) {
          if (!possibleName || visited.has(possibleName)) continue;
          visited.add(possibleName);
          parent.set(possibleName, { from: typeName, field: field.name, fragment: possibleName });
          queue.push(possibleName);
        }
        continue;
      }
      visited.add(field.typeName);
      parent.set(field.typeName, { from: typeName, field: field.name });
      queue.push(field.typeName);
      for (const possibleName of schema.types[field.typeName]?.possibleTypes ?? []) {
        if (!possibleName || visited.has(possibleName)) continue;
        visited.add(possibleName);
        parent.set(possibleName, { from: typeName, field: field.name, fragment: possibleName });
        queue.push(possibleName);
      }
    }
  }
  const keep = new Set<string>();
  for (const typeName of matching) {
    let current: string | undefined = typeName;
    let guard = 0;
    while (current && !keep.has(current) && guard < 10000) {
      keep.add(current);
      current = parent.get(current)?.from;
      guard += 1;
    }
  }
  return { parent, keep };
}

function searchFields(
  schema: GraphQLExplorerSchema,
  typeName: string | undefined,
  path: string[],
  ancestors: Set<string>,
  operation: GraphQLOperationKind,
  selection: Selection,
  filter: string,
  parent: Map<string, SchemaEdge>,
  keep: Set<string>,
): GraphQLTreeNode[] {
  if (!typeName || ancestors.has(typeName)) return [];
  const typeDef = schema.types[typeName];
  if (!typeDef?.fields?.length) return [];
  const childAncestors = withType(ancestors, typeName);
  const nodes: GraphQLTreeNode[] = [];
  for (const field of typeDef.fields) {
    if (field.name === "__typename") continue;
    const fieldPath = [...path, field.name];
    const key = fieldPath.join(".");
    let show = matches(filter, field.name, field.description, field.type);
    const returnName = field.typeName;
    let edgeType = false;
    if (returnName && keep.has(returnName)) {
      const edge = parent.get(returnName);
      if (edge && !edge.fragment && edge.from === typeName && edge.field === field.name) {
        edgeType = true;
        show = true;
      }
    }
    const fragments: string[] = [];
    for (const possibleName of schema.types[returnName]?.possibleTypes ?? []) {
      const edge = parent.get(possibleName);
      if (
        edge &&
        edge.fragment === possibleName &&
        edge.from === typeName &&
        edge.field === field.name &&
        keep.has(possibleName)
      ) {
        fragments.push(possibleName);
        show = true;
      }
    }
    if (!show) continue;
    const children: GraphQLTreeNode[] = [];
    for (const arg of field.args ?? []) {
      if (matches(filter, arg.name, arg.description, arg.type)) {
        children.push(argNode(arg, fieldPath, `${key}.${arg.name}`, operation, selection));
      }
    }
    if (edgeType && returnName && !childAncestors.has(returnName)) {
      children.push(
        ...searchFields(
          schema,
          returnName,
          fieldPath,
          childAncestors,
          operation,
          selection,
          filter,
          parent,
          keep,
        ),
      );
    }
    for (const possibleName of fragments) {
      const fragment = fragmentNode(possibleName, fieldPath, childAncestors, operation, selection);
      fragment.pending = undefined;
      fragment.children = searchFields(
        schema,
        possibleName,
        fragment.path,
        childAncestors,
        operation,
        selection,
        filter,
        parent,
        keep,
      );
      children.push(fragment);
    }
    nodes.push({
      id: key,
      kind: "field",
      name: field.name,
      path: fieldPath,
      operation,
      type: field.type,
      typeName: field.typeName,
      description: field.description,
      checked: selection.checkedFields.has(key),
      children,
    });
  }
  return nodes;
}

export function buildGraphQLTree(state: GraphQLViewState, filter: string): GraphQLTreeNode[] {
  const selection = selectionOf(state);
  const needle = filter.trim();
  const searched = needle ? firstPaths(state.schema, needle) : undefined;
  const roots: Array<{ operation: GraphQLOperationKind; typeName?: string; title: string }> = [
    { operation: "query", typeName: state.schema.queryType, title: "Query" },
    { operation: "mutation", typeName: state.schema.mutationType, title: "Mutation" },
    { operation: "subscription", typeName: state.schema.subscriptionType, title: "Subscription" },
  ];
  const nodes: GraphQLTreeNode[] = [];
  for (const root of roots) {
    if (!root.typeName) continue;
    const children = searched
      ? searchFields(
          state.schema,
          root.typeName,
          [],
          new Set(),
          root.operation,
          selection,
          needle,
          searched.parent,
          searched.keep,
        )
      : fieldsOf(state.schema, root.typeName, [], new Set(), root.operation, selection);
    if (needle && children.length === 0) continue;
    nodes.push({
      id: `root:${root.operation}`,
      kind: "root",
      name: root.title,
      path: [],
      operation: root.operation,
      typeName: root.typeName,
      children,
    });
  }
  if (!needle) materializeChecked(nodes, state);
  return nodes;
}
