// Finds the module-scope state a component module exports. Vite re-evaluates an edited module, so its
// module-scope signals, stores and other objects are new instances afterwards, while an importer that
// is not re-evaluated keeps the old ones. A module that exports none can still be swapped in place.
import type { ESTree } from 'vite';

type Binding =
  | { readonly kind: 'hoisted'; readonly node: ESTree.Function | ESTree.Class }
  | { readonly kind: 'imported' }
  | { readonly init: ESTree.Expression | null; readonly kind: 'const' | 'reassignable' };

function isNode(value: unknown): value is ESTree.Node {
  return typeof (value as { type?: unknown } | null)?.type === 'string';
}

/** Every binding name a declaration pattern introduces (`{ a, b: [c] }` gives `a` and `c`). */
function patternNames(pattern: ESTree.Node): string[] {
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

/** Names `node` mentions anywhere inside, without property names (`count` in `x.count`). Scopes are
 * not resolved: a local that shadows a module binding counts as that binding, which at worst
 * reloads the page where a swap would have done. */
function mentionedNames(node: ESTree.Node, names = new Set<string>()): Set<string> {
  if (node.type === 'Identifier') names.add(node.name);
  for (const [field, value] of Object.entries(node)) {
    if (field === 'property' && node.type === 'MemberExpression' && !node.computed) continue;
    if (field === 'key' && 'computed' in node && !node.computed) continue;
    for (const child of Array.isArray(value) ? value : [value]) {
      if (isNode(child)) mentionedNames(child, names);
    }
  }
  return names;
}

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

/**
 * The names under which `program`, a module, exports its own module-scope state: a binding
 * whose value is created when the module runs (`signal(0)`, `new Map()`, `{ … }`), a `let`, or a
 * function or class that uses one. The class `defineView` returns, primitive constants, other
 * functions and classes, and anything imported from another module are not state. Unknown expressions
 * count as state, because a needless reload is safer than a stale instance.
 */
export function exportedState(program: ESTree.Program): string[] {
  const bindings = moduleBindings(program);
  // A binding that is being resolved already adds nothing to the answer (mutual recursion).
  const visited = new Set<string>();

  const isStateBinding = (name: string): boolean => {
    const binding = bindings.get(name);
    if (binding === undefined || binding.kind === 'imported' || visited.has(name)) return false;
    visited.add(name);
    try {
      if (binding.kind === 'hoisted') return isState(binding.node);
      if (binding.init !== null && isComponent(binding.init)) return false;
      return binding.kind === 'reassignable' || binding.init === null || isState(binding.init);
    } finally {
      visited.delete(name);
    }
  };

  const isState = (node: ESTree.Node): boolean => {
    switch (node.type) {
      case 'Literal':
      case 'TemplateLiteral':
      case 'BinaryExpression':
      case 'UnaryExpression':
        return false;
      case 'Identifier':
        return isStateBinding(node.name);
      case 'MemberExpression':
        return isState(node.object);
      case 'LogicalExpression':
        return isState(node.left) || isState(node.right);
      case 'ConditionalExpression':
        return isState(node.consequent) || isState(node.alternate);
      case 'ParenthesizedExpression':
        return isState(node.expression);
      case 'ClassDeclaration':
      case 'ClassExpression':
        return (
          node.body.body.some(
            (member) =>
              member.type === 'StaticBlock' ||
              (member.type === 'PropertyDefinition' &&
                member.static &&
                member.value !== null &&
                isState(member.value))
          ) || [...mentionedNames(node)].some(isStateBinding)
        );
      case 'FunctionDeclaration':
      case 'FunctionExpression':
      case 'ArrowFunctionExpression':
        return [...mentionedNames(node)].some(isStateBinding);
      default:
        return !isComponent(node);
    }
  };

  return program.body.flatMap((statement) => {
    if (statement.type === 'ExportDefaultDeclaration')
      return isState(statement.declaration) ? ['default'] : [];
    if (statement.type !== 'ExportNamedDeclaration' || statement.source !== null) return [];
    const { declaration } = statement;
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
