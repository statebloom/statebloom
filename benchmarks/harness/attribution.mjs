// benchmarks/harness/attribution.mjs — what a CPU profile and a pair of heap snapshots of Chrome say
// about one element (../element-cost/attribute.mjs). Pure functions.

/** A function of the page's script has the address of that script, and one of the browser has none. */
const isBrowser = ({ url, scriptId }) => url === '' && String(scriptId) === '0';
/** What V8 writes for time that no function took. Neither is work of the page. */
const IDLE = new Set(['(idle)', '(program)', '(root)']);

/**
 * Where the time of a CPU profile went, in the unit of its time stamps (µs).
 *
 * `isPage(url)` says which scripts are the page's. `layoutIn` is the name of the function that only makes
 * the browser lay out the page. Time outside both, such as the tool's own, is in no value. `nameOf(frame)`
 * is what a function of the page is called in the result.
 *
 * Returns the time by `kind` (`script`, `browser`, `layout`, `collection`), by function without its
 * callees (`self`), and as a tree of calls, each with its callees (`calls`). Code that V8 inlined counts
 * for the function it was written in.
 * @param {any} profile
 * @param {{ isPage: (url: string) => boolean, layoutIn: string, nameOf: (frame: any) => string }} options
 */
export function attributeTime(profile, { isPage, layoutIn, nameOf }) {
  const nodes = new Map(profile.nodes.map((node) => [node.id, node]));
  const parents = new Map();
  for (const { id, children = [] } of profile.nodes) {
    for (const child of children) parents.set(child, id);
  }
  /** The frames of the page and of the browser below it, from the outermost one; `undefined` if none. */
  const stacks = new Map();
  const stackOf = (id) => {
    if (stacks.has(id)) return stacks.get(id);
    const { callFrame: frame } = nodes.get(id);
    const above = parents.has(id) ? stackOf(parents.get(id)) : undefined;
    let stack;
    if (frame.functionName === layoutIn) stack = [{ kind: 'layout', name: '(layout)' }];
    else if (isPage(frame.url)) {
      stack = [...(above ?? []), { kind: 'script', name: nameOf(frame) }];
    } else if (above?.[0].kind === 'layout') stack = above;
    else if (frame.functionName === '(garbage collector)') {
      stack = [{ kind: 'collection', name: '(garbage collection)' }];
    } else if (above !== undefined && isBrowser(frame) && !IDLE.has(frame.functionName)) {
      stack = [...above, { kind: 'browser', name: `[${frame.functionName}]` }];
    }
    stacks.set(id, stack);
    return stack;
  };
  const kinds = { script: 0, browser: 0, layout: 0, collection: 0 };
  /** @type {Record<string, number>} */
  const self = {};
  /** @type {{ name: string, time: number, calls: Map<string, any> }} */
  const root = { name: '', time: 0, calls: new Map() };
  for (const [at, id] of profile.samples.entries()) {
    const stack = stackOf(id);
    if (stack === undefined) continue;
    // A sample stands for the time until the next one.
    const time = profile.timeDeltas[at + 1] ?? 0;
    const { kind, name } = stack.at(-1);
    kinds[kind] += time;
    self[name] = (self[name] ?? 0) + time;
    let call = root;
    call.time += time;
    for (const frame of stack) {
      let next = call.calls.get(frame.name);
      if (next === undefined) {
        next = { name: frame.name, time: 0, calls: new Map() };
        call.calls.set(frame.name, next);
      }
      next.time += time;
      call = next;
    }
  }
  return { kinds, self, calls: root };
}

/** Adds the call tree `from` to `into`. */
export function mergeCalls(into, from) {
  into.time += from.time;
  for (const [name, call] of from.calls) {
    if (!into.calls.has(name)) into.calls.set(name, { name, time: 0, calls: new Map() });
    mergeCalls(into.calls.get(name), call);
  }
  return into;
}

/** Reads the flat arrays of a heap snapshot. */
function reader({ snapshot, nodes, edges, strings }) {
  const { node_fields, node_types, edge_fields, edge_types } = snapshot.meta;
  const at = Object.fromEntries(node_fields.map((name, index) => [name, index]));
  const edgeAt = Object.fromEntries(edge_fields.map((name, index) => [name, index]));
  const width = node_fields.length;
  const firstEdges = new Uint32Array(nodes.length / width + 1);
  for (let index = 0; index < firstEdges.length - 1; index += 1) {
    firstEdges[index + 1] = firstEdges[index] + nodes[index * width + at.edge_count];
  }
  return {
    count: nodes.length / width,
    id: (index) => nodes[index * width + at.id],
    type: (index) => node_types[at.type][nodes[index * width + at.type]],
    name: (index) => strings[nodes[index * width + at.name]],
    size: (index) => nodes[index * width + at.self_size],
    /** Calls `visit(target, name)` for what `index` holds strongly; `name` is '' for a place without one. */
    eachHeld(index, visit) {
      for (let edge = firstEdges[index]; edge < firstEdges[index + 1]; edge += 1) {
        const from = edge * edge_fields.length;
        const type = edge_types[edgeAt.type][edges[from + edgeAt.type]];
        if (type === 'weak' || type === 'shortcut') continue;
        const named = type === 'property' || type === 'context' || type === 'internal';
        const name = named ? strings[edges[from + edgeAt.name_or_index]] : '';
        visit(edges[from + edgeAt.to_node] / width, name);
      }
    },
  };
}

/** What the browser holds for an element: nodes of the document, their styles and their layout. */
const BROWSER = '(DOM and layout)';
/** The fields where a StateBloom element and a `LitElement` keep the root part of their template. */
const ROOT_PARTS = new Set(['_$litPart$', '_$Do']);

/** What kind of thing a node is, without what differs from one element to the next. */
function kindOf(heap, index, tag, holder) {
  const type = heap.type(index);
  const name = heap.name(index);
  if (type === 'closure') return 'closure';
  if (name.startsWith('system / Context')) return 'variables of a closure';
  if (type === 'array' || name === '') return `array of ${holder}`;
  if (name === `<${tag}>`) return '<element>';
  return name
    .replace(/^(system|blink) ?(\/|::) ?/, '')
    .replace(/<.*>$/, (rest) => (name.startsWith('<') ? rest : ''));
}

/**
 * What the elements `<tag>` of the page keep: the difference of two heap snapshots, one from before they
 * were mounted and one from after, in bytes per element.
 *
 * Every object that is new counts for the element it is nearest to, by the shortest way the references
 * go. So a shared object, such as a row of the engine's tables, is in `shared`. Returns the bytes by
 * `types` and by `holders`: the field of the element where the way starts, or `(DOM and layout)` for what
 * the browser holds. `paths` has the whole way.
 * @param {any} before
 * @param {any} after
 * @param {string} tag
 */
export function attributeHeap(before, after, tag) {
  const old = reader(before);
  const known = new Set();
  for (let index = 0; index < old.count; index += 1) known.add(old.id(index));
  const heap = reader(after);
  const isNew = (index) => !known.has(heap.id(index));

  /** Per reached node its way from the element, and the field it starts with. */
  const ways = new Map();
  let queue = [];
  for (let index = 0; index < heap.count; index += 1) {
    if (heap.name(index) !== `<${tag}>` || !isNew(index)) continue;
    ways.set(index, { holder: '(the element)', path: '', kind: '<element>' });
    queue.push(index);
  }
  const elements = queue.length;
  if (elements === 0) throw new Error(`no new <${tag}> in the heap snapshot`);
  while (queue.length > 0) {
    const reached = [];
    for (const index of queue) {
      const from = ways.get(index);
      heap.eachHeld(index, (target, name) => {
        if (ways.has(target) || !isNew(target)) return;
        const kind = kindOf(heap, target, tag, from.kind);
        const native = heap.type(target) === 'native' && !kind.includes('PropertyArray');
        // A node of the document has one place, whichever object leads to it first.
        if (native) ways.set(target, { holder: BROWSER, path: `[${kind}]`, kind });
        else {
          const starts = from.path === '' || (from.holder === BROWSER && name !== '');
          const field = ROOT_PARTS.has(name) ? '(the part of lit-html)' : `.${name}`;
          const step = name === '' ? `[${kind}]` : name;
          ways.set(target, {
            holder: starts ? field : from.holder,
            path: `${from.path} ${step}`.trim(),
            kind,
          });
        }
        reached.push(target);
      });
    }
    queue = reached;
  }

  const result = { elements, total: 0, shared: 0, types: {}, holders: {}, paths: {} };
  const add = (group, name, bytes) => {
    group[name] = (group[name] ?? 0) + bytes / elements;
  };
  for (let index = 0; index < heap.count; index += 1) {
    if (!isNew(index)) continue;
    const bytes = heap.size(index);
    result.total += bytes / elements;
    const way = ways.get(index);
    if (way === undefined) {
      result.shared += bytes / elements;
      continue;
    }
    add(result.types, way.kind, bytes);
    add(result.holders, way.holder, bytes);
    add(result.paths, `${way.path || '(the element)'}: ${way.kind}`, bytes);
  }
  return result;
}

/**
 * The entries of two groups side by side, the largest difference of `subject` above `reference` first.
 * Leaves out what is under `least` in both.
 */
export const sideBySide = (subject, reference, least = 0) =>
  [...new Set([...Object.keys(subject), ...Object.keys(reference)])]
    .map((name) => {
      const [a, b] = [subject[name] ?? 0, reference[name] ?? 0];
      return { name, subject: a, reference: b, difference: a - b };
    })
    .filter((row) => Math.max(row.subject, row.reference) >= least)
    .toSorted((a, b) => b.difference - a.difference || (a.name < b.name ? -1 : 1));
