// Finds the module-scope state a component module exports. Vite re-evaluates an edited module, so its
// module-scope signals, stores and other objects are new instances afterwards, while an importer that
// is not re-evaluated keeps the old ones. A module that exports none can still be swapped in place.
import type { ESTree } from 'vite';

type Binding =
  | { readonly kind: 'hoisted'; readonly node: ESTree.Function | ESTree.Class }
  | { readonly kind: 'imported' }
  | { readonly init: ESTree.Expression | null; readonly kind: 'const' | 'reassignable' };

export function isNode(value: unknown): value is ESTree.Node {
  return typeof (value as { type?: unknown } | null)?.type === 'string';
}

/** Every binding name a declaration pattern introduces (`{ a, b: [c] }` gives `a` and `c`). */
export function patternNames(pattern: ESTree.Node): string[] {
  switch (pattern.type) {
    case 'Identifier':
      return [pattern.name];
    case 'ObjectPattern':
      return pattern.properties.flatMap((p) =>
        patternNames(p.type === 'RestElement' ? p.argument : p.value)
      );
    case 'ArrayPattern':
      return pattern.elements.flatMap((element) => (element === null ? [] : patternNames(element)));
    case 'AssignmentPattern':
      return patternNames(pattern.left);
    case 'RestElement':
      return patternNames(pattern.argument);
    default:
      return [];
  }
}

/** Adds to `names` those `node` mentions anywhere inside, without property names (`count` in
 * `x.count`). Scopes are not resolved: a local that shadows a module binding counts as that binding,
 * which at worst reloads the page where a swap would have done. */
function mentionedNames(node: ESTree.Node, names: Set<string>): void {
  if (node.type === 'Identifier') names.add(node.name);
  for (const [field, value] of Object.entries(node)) {
    if (field === 'property' && node.type === 'MemberExpression' && !node.computed) continue;
    if (field === 'key' && 'computed' in node && !node.computed) continue;
    for (const child of Array.isArray(value) ? value : [value]) {
      if (isNode(child)) mentionedNames(child, names);
    }
  }
}

/** Whether a declaration is TypeScript that leaves nothing at run time. */
const isErased = (node: ESTree.Node): boolean =>
  node.type === 'TSInterfaceDeclaration' ||
  node.type === 'TSTypeAliasDeclaration' ||
  node.type === 'TSDeclareFunction' ||
  ('declare' in node && node.declare === true);

function moduleBindings(program: ESTree.Program): Map<string, Binding> {
  const bindings = new Map<string, Binding>();
  for (const statement of program.body) {
    if (statement.type === 'ImportDeclaration') {
      for (const { local } of statement.specifiers) bindings.set(local.name, { kind: 'imported' });
      continue;
    }
    const declaration =
      statement.type === 'ExportNamedDeclaration' || statement.type === 'ExportDefaultDeclaration'
        ? statement.declaration
        : statement;
    if (declaration && isErased(declaration)) continue;
    if (declaration?.type === 'VariableDeclaration') {
      const kind = declaration.kind === 'const' ? 'const' : 'reassignable';
      for (const { id, init } of declaration.declarations) {
        for (const name of patternNames(id)) bindings.set(name, { init, kind });
      }
    } else if (
      (declaration?.type === 'FunctionDeclaration' || declaration?.type === 'ClassDeclaration') &&
      declaration.id
    ) {
      bindings.set(declaration.id.name, { kind: 'hoisted', node: declaration });
    }
  }
  return bindings;
}

const isComponent = (node: ESTree.Node): boolean =>
  node.type === 'CallExpression' &&
  node.callee.type === 'Identifier' &&
  node.callee.name === 'defineView';

/** Whether a statement of the module itself is a `defineView(…)` call or keeps the result of one. */
export function definesView(program: ESTree.Program): boolean {
  return program.body.some((statement) => {
    if (statement.type === 'ExpressionStatement') return isComponent(statement.expression);
    if (statement.type === 'ExportDefaultDeclaration') return isComponent(statement.declaration);
    const declaration =
      statement.type === 'ExportNamedDeclaration' ? statement.declaration : statement;
    return (
      declaration?.type === 'VariableDeclaration' &&
      declaration.declarations.some(({ init }) => init !== null && isComponent(init))
    );
  });
}

/** What a node says about state without following the bindings it uses. */
interface Reading {
  /** It is state, whatever `names` are. */
  readonly isState: boolean;
  /** The names it uses: it is state too when one of them is. */
  readonly names: ReadonlySet<string>;
}
const STATE: Reading = { isState: true, names: new Set() };
const STATELESS: Reading = { isState: false, names: new Set() };

/** Whether `node` is state by itself. Adds the names that would make it state to `names`. */
function isStateByItself(node: ESTree.Node, names: Set<string>): boolean {
  switch (node.type) {
    case 'Literal':
    case 'TemplateLiteral':
    case 'BinaryExpression':
    case 'UnaryExpression':
      return false;
    case 'Identifier':
      names.add(node.name);
      return false;
    case 'MemberExpression':
      return isStateByItself(node.object, names);
    case 'LogicalExpression':
      return isStateByItself(node.left, names) || isStateByItself(node.right, names);
    case 'ConditionalExpression':
      return isStateByItself(node.consequent, names) || isStateByItself(node.alternate, names);
    case 'ParenthesizedExpression':
      return isStateByItself(node.expression, names);
    case 'ClassDeclaration':
    case 'ClassExpression':
      mentionedNames(node, names);
      return node.body.body.some(
        (member) =>
          member.type === 'StaticBlock' ||
          (member.type === 'PropertyDefinition' &&
            member.static &&
            member.value !== null &&
            isStateByItself(member.value, names))
      );
    case 'FunctionDeclaration':
    case 'FunctionExpression':
    case 'ArrowFunctionExpression':
      mentionedNames(node, names);
      return false;
    default:
      return !isComponent(node);
  }
}

/**
 * The names under which `program`, a module, exports its own module-scope state: a binding
 * whose value is created when the module runs (`signal(0)`, `new Map()`, `{ … }`), a `let`, or a
 * function or class that uses one. The class `defineView` returns, primitive constants, other
 * functions and classes, types, and anything imported from another module are not state. Unknown
 * expressions count as state, because a needless reload is safer than a stale instance.
 */
export function exportedState(program: ESTree.Program): string[] {
  const bindings = moduleBindings(program);
  // One reading per node, so the work does not grow with the number of paths between the bindings.
  const readings = new Map<ESTree.Node, Reading>();
  const read = (node: ESTree.Node): Reading => {
    let reading = readings.get(node);
    if (reading === undefined) {
      const names = new Set<string>();
      reading = { isState: isStateByItself(node, names), names };
      readings.set(node, reading);
    }
    return reading;
  };

  const readBinding = (name: string): Reading => {
    const binding = bindings.get(name);
    if (binding === undefined || binding.kind === 'imported') return STATELESS;
    if (binding.kind === 'hoisted') return read(binding.node);
    if (binding.init !== null && isComponent(binding.init)) return STATELESS;
    return binding.kind === 'reassignable' || binding.init === null ? STATE : read(binding.init);
  };

  /** Whether `reading` is state or uses, over any number of bindings, one that is. */
  const reachesState = (reading: Reading): boolean => {
    if (reading.isState) return true;
    const reached = new Set(reading.names);
    // The loop also visits the names added while it runs.
    for (const name of reached) {
      const next = readBinding(name);
      if (next.isState) return true;
      for (const used of next.names) reached.add(used);
    }
    return false;
  };
  const isState = (node: ESTree.Node): boolean => reachesState(read(node));
  const isStateBinding = (name: string): boolean => reachesState(readBinding(name));

  return program.body.flatMap((statement) => {
    if (statement.type === 'ExportDefaultDeclaration')
      return !isErased(statement.declaration) && isState(statement.declaration) ? ['default'] : [];
    if (statement.type !== 'ExportNamedDeclaration' || statement.source !== null) return [];
    const { declaration } = statement;
    if (declaration !== null && isErased(declaration)) return [];
    if (declaration?.type === 'VariableDeclaration')
      return declaration.declarations.flatMap(({ id }) => patternNames(id)).filter(isStateBinding);
    if (declaration !== null) return isState(declaration) ? patternNames(declaration.id!) : [];
    return statement.specifiers.flatMap(({ exported, local }) =>
      local.type === 'Identifier' && isStateBinding(local.name)
        ? [exported.type === 'Identifier' ? exported.name : exported.value]
        : []
    );
  });
}
