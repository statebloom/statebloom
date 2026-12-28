// Render-snapshot/diff assertion, the Bonsai `Handle.show_diff` analogue. It serializes a subtree to
// text so a diff proves "the label updated and nothing else did": every attribute and text node is
// in play. Hand-rolled with no diff/serialization dependency, to keep this package dependency-free
// (see `src/index.ts`'s header). Consumer summary: packages/testing/README.md, "The API"; rationale:
// packages/testing/DESIGN.md.
//
// Normalization, applied to every captured element (only `stableIds` can be turned off):
//   - Attributes sorted by name (happy-dom and jsdom enumerate them in different orders).
//   - `class` included, tokens sorted. `style` excluded.
//   - Live form state (`checked`, `selected`, `open`, `value`) read from the property and shown as a
//     pseudo-attribute that replaces the attribute of the same name.
//   - Whitespace runs collapsed and trimmed; an empty text node contributes no line.
//   - Comment nodes dropped. Load-bearing: lit-html part markers would otherwise put a per-render
//     hash into every snapshot (see `render-snapshot-lit.test.ts` in `packages/view`).
//   - An open shadow root is what shows, so it takes the place of its host's children: a `<slot>` in
//     it stands for the nodes assigned to it, else its fallback, and gets no line of its own; its
//     `<style>` elements are dropped. Light-DOM children that no slot shows are left out. A closed
//     shadow root cannot be read, so its host's own children are serialized.
//   - Custom states (`:state(...)`) not observed.
//
// Generated ids are stabilized by reference, not erased. Each distinct id value gets a token
// (`«id1»`, `«id2»`, …) by first appearance in document order (attributes in sorted order), and
// every occurrence is rewritten: the `id` attribute and the ID-reference attributes
//   for, form, list, popovertarget, commandfor, aria-activedescendant, aria-details, aria-errormessage
// plus the space-separated ID-reference lists (tokenized per id, order kept)
//   headers, aria-controls, aria-labelledby, aria-describedby, aria-owns, aria-flowto
// An IDREF naming an id outside the subtree still gets a token. A mis-wired reference shows as a
// different token. `{ stableIds: false }` keeps literal values.
//
// The token map lives for the lifetime of the view: `renderSnapshot()` creates one and every later
// `diff()`/`text()` reuses it. Numbering is sparse after a removal; do not compact it, since that
// renumbers surviving ids. Two `renderSnapshot()` calls have independent maps.
//
// Lines: one element per line (`<tag attr="v" ...>`), two spaces of indent per depth, no closing-tag
// lines; each text node on its own JSON-quoted line. Diff: an LCS over the two line arrays, never a
// positional compare.
/** Options of {@link renderSnapshot}. */
export interface RenderSnapshotOptions {
  /** Stabilize generated/author ids by reference (see the module header). Default `true`; pass
   * `false` to see literal id/IDREF values instead. */
  readonly stableIds?: boolean;
}

/** Options of {@link RenderSnapshotView.diff}. */
export interface RenderSnapshotDiffOptions {
  /** Unchanged lines of context to include around each change. Default `0` — the point of this
   * helper is a small, self-describing inline snapshot; widen it when a change needs surrounding
   * lines to make sense. */
  readonly context?: number;
}

/**
 * What {@link renderSnapshot} returns: `diff()` for the change since the last call, and `text()`
 * for the current serialization.
 */
export interface RenderSnapshotView {
  /**
   * Diff the subtree's current serialization against the baseline, then advance the baseline to the
   * current state — matching Bonsai's `Handle.show_diff`. Each `diff()` covers one step:
   * `act(); view.diff();` twice in a row shows two independent one-step diffs without accumulating
   * the first diff into the second. This is a surprising shape for a JS testing API (most "snapshot"
   * helpers compare against a single fixed baseline) — call it out at the call site if it is not
   * obvious from context.
   *
   * Returns `''` when nothing changed, so `expect(view.diff()).toBe('')` is the "this interaction
   * changed nothing" assertion — including nothing the test author thought to check.
   *
   * Synchronous by design: `diff()` reads the DOM exactly as it stands when called; it does not
   * `await settle()` internally. Reaching for `settle()` here would make every `diff()` call async
   * for every caller — including the (default, synchronous-scheduler) common case that never needs
   * it — and would silently paper over a caller who forgot to await a pending render: the diff would
   * "eventually" look right instead of the test failing loud at the point the timing bug actually
   * is. A caller using a microtask-coalescing or rAF-based scheduler awaits `settle()` (from this
   * same package) themselves, at the call site, before calling `diff()` — exactly as they do before
   * any other post-render assertion.
   */
  readonly diff: (options?: RenderSnapshotDiffOptions) => string;
  /** The subtree's current full serialization, without touching the baseline. Use this for an
   * initial-render assertion (`toMatchInlineSnapshot`) where there is no "before" to diff against. */
  readonly text: () => string;
}

const ELEMENT_NODE = 1;
const TEXT_NODE = 3;
const COMMENT_NODE = 8;
const FRAGMENT_NODE = 11;

/** Single-valued ID-reference attributes: exactly one id, no list syntax. */
const SINGLE_IDREF_ATTRS: ReadonlySet<string> = new Set([
  'aria-activedescendant',
  'aria-details',
  'aria-errormessage',
  'commandfor',
  'for',
  'form',
  'list',
  'popovertarget',
]);

/** Space-separated ID-reference list attributes — tokenize each id independently, list order kept. */
const LIST_IDREF_ATTRS: ReadonlySet<string> = new Set([
  'aria-controls',
  'aria-describedby',
  'aria-flowto',
  'aria-labelledby',
  'aria-owns',
  'headers',
]);

type TokenFor = (id: string) => string;

function makeTokenFor(): TokenFor {
  const tokens = new Map<string, string>();
  let counter = 0;
  return (id: string): string => {
    const existing = tokens.get(id);
    if (existing !== undefined) return existing;
    counter += 1;
    const token = `«id${counter}»`;
    tokens.set(id, token);
    return token;
  };
}

function tokenizeAttributeValue(name: string, value: string, tokenFor: TokenFor): string {
  if (name === 'id') {
    const trimmed = value.trim();
    return trimmed === '' ? value : tokenFor(trimmed);
  }
  if (SINGLE_IDREF_ATTRS.has(name)) {
    const trimmed = value.trim();
    return trimmed === '' ? value : tokenFor(trimmed);
  }
  if (LIST_IDREF_ATTRS.has(name)) {
    const tokens = value.split(/\s+/).filter((part) => part !== '');
    return tokens.length === 0 ? value : tokens.map((id) => tokenFor(id)).join(' ');
  }
  return value;
}

function escapeAttributeValue(value: string): string {
  return value.replaceAll('&', '&amp;').replaceAll('"', '&quot;');
}

function normalizeWhitespace(text: string): string {
  return text.replaceAll(/\s+/g, ' ').trim();
}

/** Properties hold live form state that attributes cannot reflect: overlay `checked`/`selected`/`open`
 * (boolean, rendered as presence) and `value` onto the attribute map so a user interaction is visible. */
function liveStateOverrides(el: Element): Map<string, string | null> {
  const overrides = new Map<string, string | null>();
  const bool = (name: string, on: boolean): void => {
    overrides.set(name, on ? '' : null);
  };
  const tag = el.tagName.toLowerCase();
  if (tag === 'input') {
    const input = el as HTMLInputElement;
    const type = input.type;
    if (type === 'checkbox' || type === 'radio') bool('checked', input.checked);
    else if (type !== 'file') overrides.set('value', input.value === '' ? null : input.value);
  } else if (tag === 'textarea') {
    const value = (el as HTMLTextAreaElement).value;
    overrides.set('value', value === '' ? null : value);
  } else if (tag === 'select') {
    const value = (el as HTMLSelectElement).value;
    overrides.set('value', value === '' ? null : value);
  } else if (tag === 'option') {
    bool('selected', (el as HTMLOptionElement).selected);
  } else if (tag === 'details' || tag === 'dialog') {
    bool('open', (el as HTMLDetailsElement).open);
  }
  return overrides;
}

function serializeOpenTag(el: Element, stableIds: boolean, tokenFor: TokenFor): string {
  const attrs = new Map<string, string>();
  for (const attr of Array.from(el.attributes)) {
    if (attr.name !== 'style') attrs.set(attr.name, el.getAttribute(attr.name) ?? '');
  }
  for (const [name, value] of liveStateOverrides(el)) {
    if (value === null) attrs.delete(name);
    else attrs.set(name, value);
  }
  const names = Array.from(attrs.keys()).sort();
  const parts: string[] = [];
  for (const name of names) {
    const raw = attrs.get(name) ?? '';
    let value: string;
    if (name === 'class') {
      const tokens = raw.split(/\s+/).filter((token) => token !== '');
      value = tokens.sort().join(' ');
    } else if (stableIds) {
      value = tokenizeAttributeValue(name, raw, tokenFor);
    } else {
      value = raw;
    }
    parts.push(`${name}="${escapeAttributeValue(value)}"`);
  }
  const tag = el.tagName.toLowerCase();
  return parts.length === 0 ? `<${tag}>` : `<${tag} ${parts.join(' ')}>`;
}

interface Line {
  readonly depth: number;
  readonly text: string;
}

function serializeInto(
  el: Element,
  depth: number,
  stableIds: boolean,
  tokenFor: TokenFor,
  lines: Line[]
): void {
  lines.push({ depth, text: serializeOpenTag(el, stableIds, tokenFor) });
  serializeNodes((el.shadowRoot ?? el).childNodes, depth + 1, stableIds, tokenFor, lines);
}

/** Whether `node` is inside a shadow tree. */
function inShadowTree(node: Node): boolean {
  const root = node.getRootNode();
  return root.nodeType === FRAGMENT_NODE && 'host' in root;
}

function serializeNodes(
  nodes: Iterable<Node>,
  depth: number,
  stableIds: boolean,
  tokenFor: TokenFor,
  lines: Line[]
): void {
  for (const child of nodes) {
    if (child.nodeType === COMMENT_NODE) continue; // dropped — see module header
    if (child.nodeType === TEXT_NODE) {
      const text = normalizeWhitespace(child.textContent ?? '');
      if (text !== '') lines.push({ depth, text: JSON.stringify(text) });
      continue;
    }
    if (child.nodeType !== ELEMENT_NODE) continue; // e.g. CDATA/PI — not relevant in an HTML DOM
    const element = child as Element;
    const { localName } = element;
    if ((localName === 'slot' || localName === 'style') && inShadowTree(element)) {
      if (localName === 'style') continue;
      const assigned = (element as HTMLSlotElement).assignedNodes();
      const shown = assigned.length > 0 ? assigned : element.childNodes;
      serializeNodes(shown, depth, stableIds, tokenFor, lines);
      continue;
    }
    serializeInto(element, depth, stableIds, tokenFor, lines);
  }
}

function serialize(el: Element, stableIds: boolean, tokenFor: TokenFor): string[] {
  const lines: Line[] = [];
  serializeInto(el, 0, stableIds, tokenFor, lines);
  return lines.map((line) => '  '.repeat(line.depth) + line.text);
}

interface DiffOp {
  readonly line: string;
  readonly type: 'add' | 'remove' | 'same';
}

/** Longest-common-subsequence diff over two line arrays — see packages/testing/DESIGN.md for why a naive
 * positional compare is not good enough here. */
function diffLines(before: readonly string[], after: readonly string[]): DiffOp[] {
  const n = before.length;
  const m = after.length;
  const dp: number[][] = Array.from({ length: n + 1 }, () => new Array<number>(m + 1).fill(0));
  for (let i = n - 1; i >= 0; i -= 1) {
    for (let j = m - 1; j >= 0; j -= 1) {
      dp[i]![j] =
        before[i] === after[j] ? dp[i + 1]![j + 1]! + 1 : Math.max(dp[i + 1]![j]!, dp[i]![j + 1]!);
    }
  }
  const ops: DiffOp[] = [];
  let i = 0;
  let j = 0;
  while (i < n && j < m) {
    if (before[i] === after[j]) {
      ops.push({ line: before[i]!, type: 'same' });
      i += 1;
      j += 1;
    } else if (dp[i + 1]![j]! >= dp[i]![j + 1]!) {
      ops.push({ line: before[i]!, type: 'remove' });
      i += 1;
    } else {
      ops.push({ line: after[j]!, type: 'add' });
      j += 1;
    }
  }
  while (i < n) {
    ops.push({ line: before[i]!, type: 'remove' });
    i += 1;
  }
  while (j < m) {
    ops.push({ line: after[j]!, type: 'add' });
    j += 1;
  }
  return ops;
}

function formatDiff(ops: readonly DiffOp[], context: number): string {
  const changedIndexes: number[] = [];
  for (const [index, op] of ops.entries()) {
    if (op.type !== 'same') changedIndexes.push(index);
  }
  if (changedIndexes.length === 0) return '';

  const ranges: Array<[number, number]> = [];
  for (const index of changedIndexes) {
    const start = Math.max(0, index - context);
    const end = Math.min(ops.length - 1, index + context);
    const last = ranges.at(-1);
    if (last !== undefined && start <= last[1] + 1) {
      last[1] = Math.max(last[1], end);
    } else {
      ranges.push([start, end]);
    }
  }

  const out: string[] = [];
  for (const [start, end] of ranges) {
    if (out.length > 0) out.push('  …');
    for (let index = start; index <= end; index += 1) {
      const op = ops[index]!;
      const prefix = op.type === 'add' ? '+ ' : op.type === 'remove' ? '- ' : '  ';
      out.push(prefix + op.line);
    }
  }
  return out.join('\n');
}

/**
 * Capture a render snapshot of `el` and its light-DOM subtree, eagerly, at call time — the returned
 * baseline fixes the subtree's state at the moment `renderSnapshot()` runs, before any later
 * changes. Call it after mounting/connecting the element you want a baseline for: constructing it
 * against an unconnected or not-yet-rendered element captures an empty (or pre-render) baseline,
 * and the first `diff()` will then show the entire initial render as one large addition rather than
 * nothing because the caller captured the baseline too early. Capture is not lazy
 * (deferring the first read to the first `diff()` call) because that would make the moment a
 * baseline is fixed depend on when `diff()` happens to be called rather than on this call site,
 * which is a harder invariant to reason about than "capture happens here, on this line."
 */
export function renderSnapshot(
  el: Element,
  options: RenderSnapshotOptions = {}
): RenderSnapshotView {
  const stableIds = options.stableIds ?? true;
  // One token map for this view's entire lifetime — see the module header's "The token map lives for
  // the lifetime of the view" note for why this must not be recreated inside `serialize()` per call.
  const tokenFor = makeTokenFor();
  let baseline = serialize(el, stableIds, tokenFor);
  return {
    diff(diffOptions: RenderSnapshotDiffOptions = {}): string {
      const current = serialize(el, stableIds, tokenFor);
      const ops = diffLines(baseline, current);
      baseline = current; // advances the baseline — see the RenderSnapshotView.diff doc comment.
      return formatDiff(ops, diffOptions.context ?? 0);
    },
    text(): string {
      return serialize(el, stableIds, tokenFor).join('\n');
    },
  };
}
