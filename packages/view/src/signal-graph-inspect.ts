// Dev-only signal-graph introspection: for a `signal`/`computed`/`effect` handle, what it read
// (sources), what reads it (dependents) and its last change (value and time). It is the data behind
// the `@statebloom/devtools` signals panel.
//
// Mechanism. `signals.ts` creates one registry in development builds and calls it at node creation:
// `trackSignal` (wraps the accessor's `set` to record the committed value), `computedProbe` (wraps the
// compute function to record each evaluation, settled against the node's `version` so only an
// evaluation that changed the value counts) and `trackEffect`. Every record hangs off a `WeakMap`
// keyed by the public handle or by the internal node, so an unreferenced node is still collected. The
// graph itself is read straight from the live `sources`/`observers` sets at inspection time, never
// copied or mirrored, so a snapshot is always the current graph.
//
// Dev-only and absent from production. `signals.ts` reaches this module only inside the bare
// `process.env.NODE_ENV !== 'production'` branch that also installs the bare-read and top-level read
// guards, so a production bundle folds the call away and `"sideEffects": false` drops the module.
// Production cost: one `!== undefined` check per node creation, nothing on the read or write path.
// `signal-graph-inspect.prod-bundle.node.test.ts` asserts the absence against a real bundler.
//
// The registry retains the last changed value of each tracked node (development only), so a large
// value stays reachable as long as its node does.

import type { Dispose } from './signals.js';

/** What kind of node a handle is. An `effect` is a leaf: it has sources and no dependents. */
export type NodeKind = 'signal' | 'computed' | 'effect';

/** The last committed change of a node: the value it took and the wall-clock time (`Date.now()`). */
export interface NodeChange {
  readonly at: number;
  readonly value: unknown;
}

/** A node in a snapshot's `sources`/`dependents`. `inspect()` takes a fresh snapshot of it, so a
 * consumer can walk the graph without holding the original handle. */
export interface NodeRef {
  /** Stable for the node's lifetime; assigned in creation order. */
  readonly id: number;
  inspect(): NodeInspection;
  readonly kind: NodeKind;
  /** `name`, or `(unnamed <kind> #<id>)` when none was given. */
  readonly label: string;
  /** The `options.name` the node was created with. */
  readonly name: string | undefined;
}

/** A point-in-time view of one node and its neighbours in the reactive graph. */
export interface NodeInspection extends NodeRef {
  /** How many changes were recorded. */
  readonly changeCount: number;
  /** For a signal without a `name`: where it was created, as `/src/cart.ts:12`. */
  readonly createdAt: string | undefined;
  /** What currently reads this node. A computed nothing observes has none. */
  readonly dependents: readonly NodeRef[];
  /** False for an effect, and for a computed that has not evaluated yet. */
  readonly hasValue: boolean;
  /** The last change, or `undefined` when none was recorded since the node was created. An effect
   * has none. */
  readonly lastChange: NodeChange | undefined;
  /** What this node read on its latest run. */
  readonly sources: readonly NodeRef[];
  /** The value observers currently see. For a computed this is the value of its last change, so
   * inspecting it never forces a recompute. */
  readonly value: unknown;
}

/** The structural slice of `signals.ts`'s `Producer`/`Reaction` the registry reads. */
export interface GraphNode {
  readonly disposed?: boolean | undefined;
  readonly name?: string | undefined;
  readonly observers?: ReadonlySet<GraphNode> | undefined;
  readonly sources?: ReadonlySet<GraphNode>;
  readonly version?: number;
}

/** A writable signal handle, as far as the registry is concerned. */
interface SignalHandle {
  peek(): unknown;
  set(next: never): void;
}

/** What `computed()` swaps in for its compute function. `bind` runs once, after the node exists. */
export interface ComputedProbe<T> {
  bind(handle: object, node: GraphNode): void;
  readonly compute: () => T;
}

/** A signal that was written since an effect ran, for {@link NodeRegistry.watchRun}. */
export interface WrittenSignal {
  /** The signal holds the value of a consumed context: the name of its key, if that has one. */
  readonly context: { readonly name: string | undefined } | undefined;
  /** Where the signal was created, as `/src/cart.ts:12`; `undefined` when the engine does not say. */
  readonly createdAt: string | undefined;
  readonly id: number;
  readonly name: string | undefined;
}

export interface NodeRegistry {
  /** Make `view` (a `readonly()` wrapper) resolve to the node `target` resolves to. */
  alias(view: object, target: object): void;
  computedProbe<T>(fn: () => T): ComputedProbe<T>;
  /** The writes until now have reached every effect: forget them. */
  flushed(): void;
  inspect(handle: object): NodeInspection | undefined;
  /** Live nodes that were given a name, in creation order. */
  named(): NodeRef[];
  /** `node`, an effect, was told to run again. */
  noteRerun(node: GraphNode): void;
  /** Ids of the signals that the node of `handle` reads, directly or through computeds. */
  readSignals(handle: object): ReadonlySet<number>;
  /** Say that the signal `handle` holds the value of the context `key`. */
  setContext(handle: object, key: unknown): void;
  /** `listener` runs after a recorded change. Not per-write: only writes that changed a value. */
  subscribe(listener: () => void): Dispose;
  trackEffect(handle: object, node: GraphNode): void;
  trackSignal(handle: SignalHandle, node: GraphNode): void;
  /**
   * Remember that `node`, an effect, runs now. Call the result before its next run, while it still has the
   * sources of this one (in a cleanup): the signals written in between that it reads (`read`), and all of them.
   */
  watchRun(node: GraphNode): () => {
    readonly all: readonly WrittenSignal[];
    readonly read: readonly WrittenSignal[];
    /** The effect was told to run again (`RenderEffect.rerun`). */
    readonly rerun: boolean;
  };
}

interface Entry {
  changeCount: number;
  context: WrittenSignal['context'];
  /** An unnamed signal only: made when it was created, for its stack. */
  readonly created: Error | undefined;
  readonly id: number;
  readonly kind: NodeKind;
  lastChange: NodeChange | undefined;
  readonly node: GraphNode;
  peek: (() => unknown) | undefined;
  /** Computed only: attribute the latest evaluation to a change or discard it. */
  settle: (() => void) | undefined;
}

/** `/src/cart.ts:12` from the stack of the signal's creation: the first frame outside this package, or, when
 * all are in one directory, as in a bundle, the caller of `signal()`. */
export function creationSite(stack: string | undefined): string | undefined {
  const frames = [
    ...(stack ?? '').matchAll(/(?:^|[\s(@])((?:\w+:\/\/[^/\s]*)?\/[^\s()]*?):(\d+):\d+\)?$/gm),
  ].map(([, url = '', line = '']) => {
    const file = url.replace(/[?#].*$/, '');
    return { directory: file.slice(0, file.lastIndexOf('/')), file, line };
  });
  // The registry and `signal()` itself are the first two.
  const own = new Set(frames.slice(0, 2).map(({ file }) => file));
  const frame =
    frames.find(({ directory }) => directory !== frames[0]!.directory) ??
    frames.find(({ file }) => !own.has(file)) ??
    frames[2];
  return frame && `${frame.file.replace(/^\w+:\/\/[^/]*/, '')}:${frame.line}`;
}

/** A name for the key of a context: any value may be one. */
function contextName(key: unknown): string | undefined {
  if (typeof key === 'string') return key;
  if (typeof key === 'symbol') return key.description;
  return typeof key === 'function' && key.name !== '' ? key.name : undefined;
}

export function createNodeRegistry(): NodeRegistry {
  const byHandle = new WeakMap<object, Entry>();
  const byNode = new WeakMap<GraphNode, Entry>();
  const namedEntries = new Set<WeakRef<Entry>>();
  // Drops a collected node's ref, so the set stays the size of the live named nodes even when
  // nothing ever calls `named()`.
  const collected = new FinalizationRegistry<WeakRef<Entry>>((ref) => namedEntries.delete(ref));
  const listeners = new Set<() => void>();
  let nextId = 1;
  // The signals written since the effects last ran, each with its version from before and the number of its
  // last write. A write that changed nothing stays in, and its version tells.
  const written = new Map<Entry, { before: number | undefined; order: number }>();
  let writes = 0;
  /** Effects that were told to run again since {@link NodeRegistry.watchRun} last saw them run. */
  const rerun = new WeakSet<GraphNode>();

  const describe = (entry: Entry): WrittenSignal => ({
    context: entry.context,
    createdAt: creationSite(entry.created?.stack),
    id: entry.id,
    name: entry.node.name,
  });

  /** The signals below `node`. */
  const signalsOf = (node: GraphNode, seen = new Set<GraphNode>()): Entry[] =>
    Array.from(node.sources ?? []).flatMap((source) => {
      if (seen.has(source)) return [];
      seen.add(source);
      const entry = byNode.get(source);
      return entry?.kind === 'signal' ? [entry] : signalsOf(source, seen);
    });

  const notify = (): void => {
    for (const listener of Array.from(listeners)) listener();
  };

  const labelOf = (entry: Entry): string =>
    entry.node.name ?? `(unnamed ${entry.kind} #${entry.id})`;

  const refOf = (entry: Entry): NodeRef => ({
    id: entry.id,
    kind: entry.kind,
    name: entry.node.name,
    label: labelOf(entry),
    inspect: () => snapshot(entry),
  });

  const refsOf = (nodes: ReadonlySet<GraphNode> | undefined): NodeRef[] => {
    const refs: NodeRef[] = [];
    if (nodes === undefined) return refs;
    for (const node of nodes) {
      const entry = byNode.get(node);
      if (entry !== undefined) refs.push(refOf(entry));
    }
    return refs;
  };

  const snapshot = (entry: Entry): NodeInspection => {
    entry.settle?.();
    const hasValue =
      entry.kind === 'signal' || (entry.kind === 'computed' && entry.lastChange !== undefined);
    const value =
      entry.kind === 'signal'
        ? entry.peek?.()
        : entry.kind === 'computed'
          ? entry.lastChange?.value
          : undefined;
    return {
      ...refOf(entry),
      hasValue,
      value,
      sources: refsOf(entry.node.sources),
      dependents: refsOf(entry.node.observers),
      lastChange: entry.lastChange,
      changeCount: entry.changeCount,
      createdAt: creationSite(entry.created?.stack),
    };
  };

  const register = (kind: NodeKind, handle: object | undefined, node: GraphNode): Entry => {
    const entry: Entry = {
      id: nextId++,
      kind,
      node,
      peek: undefined,
      lastChange: undefined,
      changeCount: 0,
      context: undefined,
      created: kind === 'signal' && node.name === undefined ? new Error('created') : undefined,
      settle: undefined,
    };
    byNode.set(node, entry);
    if (handle !== undefined) byHandle.set(handle, entry);
    if (node.name !== undefined) {
      const ref = new WeakRef(entry);
      namedEntries.add(ref);
      collected.register(entry, ref);
    }
    return entry;
  };

  return {
    trackSignal(handle, node) {
      const entry = register('signal', handle, node);
      entry.peek = () => handle.peek();
      const original = handle.set as (next: unknown) => void;
      handle.set = (next: never): void => {
        const before = node.version;
        // Before the write, which runs the effects.
        written.set(entry, { before: written.get(entry)?.before ?? before, order: ++writes });
        try {
          original(next);
        } finally {
          // `version` moves only when the write was committed (not skipped as unchanged).
          if (node.version !== before) {
            entry.lastChange = { value: next, at: Date.now() };
            entry.changeCount++;
            notify();
          }
        }
      };
    },

    computedProbe<T>(fn: () => T): ComputedProbe<T> {
      let entry: Entry | undefined;
      let pending: NodeChange | undefined;
      let versionSeen = 0;
      const settle = (): void => {
        if (entry === undefined || pending === undefined) return;
        // The evaluation changed the value iff it bumped the node's version after `fn` returned.
        const version = entry.node.version ?? 0;
        if (version !== versionSeen) {
          versionSeen = version;
          entry.lastChange = pending;
          entry.changeCount++;
        }
        pending = undefined;
      };
      return {
        compute: () => {
          settle();
          const value = fn();
          pending = { value, at: Date.now() };
          notify();
          return value;
        },
        bind(handle, node) {
          entry = register('computed', handle, node);
          entry.settle = settle;
        },
      };
    },

    trackEffect(handle, node) {
      register('effect', handle, node);
    },

    flushed() {
      written.clear();
    },

    readSignals(handle) {
      const entry = byHandle.get(handle);
      return new Set(entry === undefined ? [] : signalsOf(entry.node).map(({ id }) => id));
    },

    setContext(handle, key) {
      const entry = byHandle.get(handle);
      if (entry !== undefined) entry.context = { name: contextName(key) };
    },

    noteRerun(node) {
      rerun.add(node);
    },

    watchRun(node) {
      const start = writes;
      rerun.delete(node);
      return () => {
        const since = [...written]
          .filter(([entry, { before, order }]) => order > start && entry.node.version !== before)
          .map(([entry]) => entry);
        const sources = new Set(signalsOf(node));
        return {
          all: since.map(describe),
          read: since.filter((entry) => sources.has(entry)).map(describe),
          rerun: rerun.has(node),
        };
      };
    },

    alias(view, target) {
      const entry = byHandle.get(target);
      if (entry !== undefined) byHandle.set(view, entry);
    },

    inspect(handle) {
      const entry = byHandle.get(handle);
      return entry === undefined ? undefined : snapshot(entry);
    },

    named() {
      const live: Entry[] = [];
      for (const weak of namedEntries) {
        const entry = weak.deref();
        if (entry !== undefined && entry.node.disposed !== true) live.push(entry);
      }
      return live.sort((a, b) => a.id - b.id).map(refOf);
    },

    subscribe(listener) {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
  };
}
