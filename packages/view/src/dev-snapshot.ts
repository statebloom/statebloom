// `devSnapshot()` of `@statebloom/view/dev`: what the devtools panels show a person, as one value that an agent
// or a script can read out of a running page.
//
// It has no value of a signal: a value can be personal data or something JSON has no form for. The intent logs
// come from `@statebloom/devtools`, which knows the stores and applies the redaction of its inspector. This
// package does not depend on it, so an installation adds a source to a set under a `Symbol.for` key on
// `globalThis` (`packages/devtools/src/snapshot-source.ts`).
import { getRenderStats, type RenderStat } from './render-profiler.js';
import { getNamedNodes, type NodeKind, type NodeRef } from './signals.js';

/** A signal, computed or effect in a {@link DevSnapshot}. */
export interface DevSnapshotNode {
  /** How often its value changed. */
  readonly changeCount: number;
  /** For a signal without a name: where it was created, as `/src/cart.ts:12`. */
  readonly createdAt?: string;
  /** The ids of the nodes that read it. */
  readonly dependents: readonly number[];
  readonly id: number;
  readonly kind: NodeKind;
  /** When its value last changed, in milliseconds since 1970. */
  readonly lastChangedAt?: number;
  readonly name?: string;
  /** The ids of the nodes that it read on its last run. */
  readonly sources: readonly number[];
}

/** The intent log of one store in a {@link DevSnapshot}, as the inspector of the devtools shows it. */
export interface DevSnapshotStore {
  readonly conflicts: ReadonlyArray<{
    readonly entityId: string; // parse-once-exempt: a tag of the redaction
    readonly expectedRevision: number;
    readonly intentId: string; // parse-once-exempt: a tag of the redaction
    readonly serverRevision: number;
  }>;
  readonly intents: ReadonlyArray<{
    readonly auditLabel: string;
    /** The fields that the intent changes. Their values are tags. */
    readonly change: unknown;
    readonly createdAt: number;
    readonly entityId: string; // parse-once-exempt: a tag of the redaction
    readonly id: string;
    readonly serverRevision?: number;
    readonly status: string;
  }>;
  /** The `label` of the devtools installation, when it has one. */
  readonly label?: string;
  /** The store did not answer, for example because it was closed. The lists are empty then. */
  readonly unavailable?: true;
}

/** What {@link devSnapshot} returns. `JSON.stringify` keeps all of it. */
export interface DevSnapshot {
  /** Per host name: how often it rendered, how long that took, and why it rendered last. */
  readonly renders: readonly RenderStat[];
  /** The signal graph: see `signal` of {@link DevSnapshotOptions}. */
  readonly signals: readonly DevSnapshotNode[];
  /** One entry for each store that the devtools were given. */
  readonly stores: readonly DevSnapshotStore[];
  /** The version of this shape. It changes when a field is removed or changes its meaning. */
  readonly version: 1;
}

/** Options of {@link devSnapshot}. */
export interface DevSnapshotOptions {
  /**
   * The `name` of a node. `signals` then has every node it depends on and every node that depends on it.
   * Without it, `signals` has all named nodes and their direct neighbours.
   */
  readonly signal?: string;
}

type SnapshotSource = () => Promise<DevSnapshotStore>;

function describe(ref: NodeRef): DevSnapshotNode {
  const { changeCount, createdAt, dependents, id, kind, lastChange, name, sources } = ref.inspect();
  return {
    changeCount,
    dependents: dependents.map((node) => node.id),
    id,
    kind,
    sources: sources.map((node) => node.id),
    ...(createdAt === undefined ? {} : { createdAt }),
    ...(lastChange === undefined ? {} : { lastChangedAt: lastChange.at }),
    ...(name === undefined ? {} : { name }),
  };
}

/** `start` and all that `next` reaches from there. */
function reach(start: readonly NodeRef[], next: (node: NodeRef) => readonly NodeRef[]): NodeRef[] {
  const found = new Map(start.map((node) => [node.id, node]));
  // A map iterates over what is added meanwhile.
  for (const node of found.values()) {
    for (const other of next(node)) if (!found.has(other.id)) found.set(other.id, other);
  }
  return [...found.values()];
}

function graph(name: string | undefined): DevSnapshotNode[] {
  const named = getNamedNodes();
  const start = name === undefined ? named : named.filter((node) => node.name === name);
  const nodes =
    name === undefined
      ? start.flatMap((node) => {
          const { dependents, sources } = node.inspect();
          return [node, ...sources, ...dependents];
        })
      : [
          ...reach(start, (node) => node.inspect().sources),
          ...reach(start, (node) => node.inspect().dependents),
        ];
  const byId = new Map(nodes.map((node) => [node.id, node]));
  return [...byId.values()].sort((a, b) => a.id - b.id).map(describe);
}

/**
 * What the page did, for an agent or a script: the renders with their causes, the signal graph, and the intent
 * logs of the stores that `installStatebloomDevtools()` was given. Safe to serialise. Development only: a
 * production build has no signal graph and measures no renders.
 *
 * The renders are measured from `installStatebloomDevtools()` or {@link installRuntimeProfiler} on. In a page of a
 * Vite dev server with the plugin of `@statebloom/vite-plugin`, a tool that evaluates code calls it like this:
 *
 * ```ts
 * const { devSnapshot } = await import('/@id/virtual:statebloom-dev-snapshot');
 * await devSnapshot({ signal: 'count' });
 * ```
 */
export async function devSnapshot({ signal }: DevSnapshotOptions = {}): Promise<DevSnapshot> {
  const sources = (globalThis as Record<symbol, unknown>)[
    Symbol.for('statebloom.dev-snapshot-sources')
  ] as ReadonlySet<SnapshotSource> | undefined;
  // Both before the stores answer, so that they show one moment.
  const renders = getRenderStats();
  const signals = graph(signal);
  const stores = await Promise.all([...(sources ?? [])].map((read) => read()));
  return { version: 1, renders, signals, stores };
}
