// Owned fine-grained reactivity core.
// Push-pull: a write marks dependents dirty and re-runs their effects; a read tracks the
// running effect as a subscriber. No virtual DOM, no diff pass: an effect that reads one
// signal updates exactly one thing. lit-html sits on top for templating (see ./virtual-list).
//
// `computed`/`batch`/`untrack` follow the lazy, glitch-free marking used by Solid.js and the
// TC39 Signals proposal (a.k.a. the "reactively" algorithm). A write does not eagerly recompute
// downstream computeds; it colours the graph (DIRTY = a direct source changed, CHECK = a
// transitive source *might* have changed) and only recomputes on read. That colouring is why a
// diamond (two derivations of one source, joined) settles with exactly one recompute per node
// instead of firing twice (the classic glitch).
//
// A computed is linked into its sources only while something observes it (the Preact /
// TC39 "unwatched" model). When its last observer goes, it is released: its sources drop it, so a
// long-lived signal never retains a derivation nobody reads. A released computed keeps its value
// plus the versions of the sources it was computed from, and recomputes on its next read only if
// one of those versions changed; an observer reading it again links it back.

import { REACTIVE_CYCLE } from './diagnostic-registry.js';
import { createBareSignalReadGuard } from './bare-signal-read-check.js';
import { createTopLevelReadGuard } from './top-level-signal-read-check.js';
import {
  createNodeRegistry,
  type NodeInspection,
  type NodeRef,
  type NodeRegistry,
} from './signal-graph-inspect.js';
import {
  createPropagationMeter,
  type PropagationMeter,
  type PropagationStats,
} from './signal-propagation-meter.js';

export type { PropagationStats, PropagationTurn } from './signal-propagation-meter.js';
export type { NodeChange, NodeInspection, NodeKind, NodeRef } from './signal-graph-inspect.js';

/** A writable reactive value: callable to read (and track, inside a running effect/computed), plus
 * `.get`/`.peek`/`.set` — produced by {@link signal}. */
export interface Signal<T> {
  (): T;
  /** Same read (and same tracking behavior) as calling this signal, exposed as a method to align
   * with the TC39 Signals proposal's `Signal.State#get()` shape (see the reactivity gap-analysis
   * doc §4), alongside the callable-accessor convention. */
  get(): T;
  /** Read without subscribing the current effect. */
  peek(): T;
  /**
   * Direct-value assignment only; there is no `set(prev => next)` functional-updater overload,
   * for two reasons. (1) TC39's own `Signal.State.prototype.set` takes only a direct value, and
   * this file matches TC39's `equals` option name/position to avoid a translation layer for
   * polyfill interop; a functional-updater overload would reintroduce that kind of divergence.
   * (2) A function-typed `T` makes `set(fn)` ambiguous ("store this function" vs. "compute next
   * from prev"), and external consumers may hold function-typed values. Read-modify-write is
   * `s.set(f(s.peek()))` (or `f(s())` inside `batch`).
   */
  set(next: T): void;
}

/** A `Signal<T>` with `.set` removed — what a store hands to a consumer that must only read state,
 * never write it. `Signal<T>` already satisfies this structurally; `readonly()` below produces a
 * `.set`-less object, so the restriction holds even against runtime introspection. */
export interface ReadonlySignal<T> {
  (): T;
  get(): T;
  peek(): T;
}

/** Wrap a signal in a view with no `.set`, so a consumer (e.g. a view element) can read and
 * subscribe to it but cannot write it, enforced by the object shape, not just its type. */
export function readonly<T>(sig: Signal<T>): ReadonlySignal<T> {
  const view = (() => sig()) as ReadonlySignal<T>;
  view.get = view; // the accessor itself, not one more closure per view
  view.peek = sig.peek;
  const guarded = guardAccessor === undefined ? view : guardAccessor(view, sig);
  devNodes?.alias(guarded, sig);
  return guarded;
}

/** A lazy, memoized derived value produced by {@link computed}; callable like a {@link Signal} but
 * read-only: a {@link ReadonlySignal}, so it goes wherever one is accepted. */
export interface Computed<T> extends ReadonlySignal<T> {
  (): T;
  /** Detach from all current dependencies for good; later upstream writes are then ignored and the
   * last value is returned forever. Not needed to free memory: a computed nothing observes is
   * already released by its sources. Use it to freeze a value or to run its `onCleanup()`
   * cleanups now. */
  dispose: Dispose;
  get(): T;
  /** The current value (recomputed first if a source changed) without subscribing the running
   * effect or computed; same as `untrack(() => computed())`. */
  peek(): T;
}

/** A teardown callback, returned by {@link effect}, {@link computed}'s `dispose`, and friends. */
export type Dispose = () => void;

/**
 * A node's optional debug label, split out from {@link SignalOptions} so `effect()`,
 * which has no `equals` concept (nothing to compare divergently across runs), can accept the same
 * `name` idiom without also widening to accept an `equals` it would silently ignore. `SignalOptions`
 * extends this rather than duplicating the field, so `signal()`/`computed()`/`effect()` all read
 * `options?.name` the same way.
 */
export interface NamedNodeOptions {
  /** Human-readable label for this node, surfaced via {@link getNodeName} and included in
   * `ReactiveCycleError`/flush-notification error messages when set. Without it, error messages
   * name no node. */
  name?: string;
}

/**
 * Options shared by `signal()` and `computed()`. Matches the TC39 Signals proposal's
 * `SignalOptions.equals` name and position exactly (see the reactivity gap-analysis doc §4), so a
 * TC39-polyfill interop layer needs no translation. Omitting `options` (or `equals`) means an
 * `Object.is` comparison. `equals: false` is an escape hatch that always treats a write/recompute
 * as changed, for values mutated in place (e.g. an array whose identity never changes) where
 * reference equality can never detect a real change.
 */
export interface SignalOptions<T> extends NamedNodeOptions {
  equals?: ((a: T, b: T) => boolean) | false;
}

/** True when `next` should be treated as unchanged from `prev` under `options.equals` (defaulting
 * to `Object.is` when no option is given). Shared by `signal`'s `.set` and `computed`'s recompute
 * so both comparisons stay in lockstep with the documented default. */
function isUnchanged<T>(next: T, prev: T, options: SignalOptions<T> | undefined): boolean {
  const equals = options?.equals;
  if (equals === false) return false;
  if (equals) return equals(next, prev);
  return Object.is(next, prev);
}

/** Thrown when a reaction touches itself synchronously during its own run: an effect writing to a
 * signal it also reads, or a computed reading itself mid-recompute, also through `.peek()`,
 * `untrack()` or other computeds. The CHECK/DIRTY algorithm has
 * no defined behavior for self-reference (it either no-ops or infinitely recurses), so it surfaces as
 * a crash instead of a silent single run or a bare stack overflow. It is also thrown by `flush()`
 * when the effect graph is still unsettled after 10,000 waves (a non-settling mutual-write loop). */
export class ReactiveCycleError extends Error {
  constructor(message: string) {
    super(`[${REACTIVE_CYCLE.code}] ${message} See: ${REACTIVE_CYCLE.url}.`);
    this.name = 'ReactiveCycleError';
  }
}

// Node colours. CHECK means "a source recomputed somewhere upstream — verify before trusting the
// cached value"; only a source whose value actually changed (Object.is) promotes us to DIRTY.
const CLEAN = 0;
const CHECK = 1;
const DIRTY = 2;
type NodeState = typeof CLEAN | typeof CHECK | typeof DIRTY;

/** A value source others subscribe to. `refresh` is a no-op for signals, a recompute for computeds. */
interface Producer {
  /**
   * True only while a `computed()` node's own `fn()`, or the check of its sources, is synchronously
   * on the call stack. Because execution here is fully synchronous and single-threaded, a read can
   * meet a producer with `computing === true` only when it has cycled back to it, whether directly
   * (1 hop) or indirectly (2+ hops, A→B→A / A→B→C→A). `subscribe()` throws for a tracked read, the
   * node's `refresh()` for one that never subscribes: a `peek()`, or the source check that meets a
   * cycle formed after the first run. Set/reset symmetrically
   * with the `fn()` call via try/finally, so non-cyclic nested reads (deep chains, diamonds) never
   * trip it and a thrown cycle error unwinds every frame's flag as the stack unwinds. Plain
   * `signal()` producers never set it; it stays `undefined` (falsy) for them.
   */
  computing?: boolean;
  /** On a computed: whether it is currently in its sources' `observers` sets. A computed is linked
   * only while something observes it; once its last observer is gone it is released, so a
   * long-lived source never retains a derivation nobody reads. Absent on signals (no sources). */
  linked?: boolean;
  /** Optional debug label from `options.name`, read only by error messages and
   * {@link getNodeName}; never by tracking/scheduling behavior. */
  readonly name?: string;
  /** The reactions that read this node, created by the first `subscribe()`: a signal or computed
   * that no reaction ever reads never allocates the set. */
  observers: Set<Reaction> | undefined;
  refresh(): void;
  /** Bumped whenever the value observers see changes (a committed write, a recompute to a different
   * value, the first recompute after a failure a reader saw). A released computed compares it with
   * the version it last read to tell whether its cached value is still current. */
  version: number;
}

/** A consumer of producers. Effects are leaves; computeds are both reaction and producer. */
interface Reaction {
  /** Cleanups registered via `onCleanup()` while this reaction was running. Run (in registration
   * order) before the reaction's next run and on dispose; see `runCleanups`. */
  readonly cleanups: Dispose[];
  /** Terminal flag set by dispose; a disposed reaction is never (re)linked, even by a read later in
   * the body of the very run that disposed it. */
  disposed?: boolean;
  /** Colour this node from a changed dependency, propagating to observers if it is also a producer.
   * A computed that forwards a CHECK passes itself as `from`, before it recomputes. */
  markStale(next: NodeState, from?: Producer): void;
  /** Optional debug label — see {@link Producer.name}. */
  readonly name?: string;
  readonly sources: Set<Producer>;
  state: NodeState;
}

/** A `computed()` node, with the bookkeeping that lets it be released while unobserved. */
interface ComputedNode extends Producer, Reaction {
  /** `writeEpoch` at which this released node last proved its cached value current; -1 if never. */
  checkedAt: number;
  disposed: boolean;
  linked: boolean;
  /** The versions of `sources`, in iteration order, that the cached value was computed from,
   * captured when the node is released while current; `undefined` otherwise. */
  sourceVersions: number[] | undefined;
}

/** Renders `noun` with its optional debug name inlined (`'computed'` / `'computed "counter"'`),
 * for `ReactiveCycleError` messages. */
function namedNoun(noun: string, name: string | undefined): string {
  return name === undefined ? noun : `${noun} "${name}"`;
}

// Dev-only introspection seam for devtools node identity. Maps a public signal/computed accessor or
// effect `Dispose` to the debug name it was given, without handing out the node itself (and thus
// its `sources`/`observers` sets). A WeakMap keyed by the public handle, not a property stamped onto
// it, keeps the mapping invisible to `Object.keys`/JSON serialization and lets an unreferenced node
// still be garbage collected. Only named nodes get an entry: an unnamed one would map to `undefined`
// anyway, and an entry would cost heap for every signal, computed and effect in production. Same
// shape as `latency-budget.ts`'s `getBudgetMode()`: a minimal accessor function over module-private
// state, not a public getter/setter pair on every node.
const nodeHandles = new WeakMap<object, string>();

/** Dev-only accessor: the debug name given to a `signal`/`computed`/`effect` via `options.name`,
 * or `undefined` if none was given (or `handle` is not a node this module produced). Pass the
 * `Signal`/`Computed` accessor itself, or the `Dispose` returned by `effect()`. Intended for
 * devtools/diagnostics (e.g. a signals-graph inspector); internals (`sources`/
 * `observers`) are never exposed through this seam. */
export function getNodeName(handle: object): string | undefined {
  return nodeHandles.get(handle);
}

/** Dev-only: a point-in-time view of one `signal`/`computed`/`effect` and its neighbours: what it
 * read (`sources`), what reads it (`dependents`) and its last change (value and time). Pass the
 * accessor itself, or the `Dispose` returned by `effect()`; a `readonly()` view resolves to the
 * signal it wraps. Each entry of `sources`/`dependents` is a {@link NodeRef} whose `inspect()` takes
 * the same snapshot of that node, so the graph can be walked without holding its handles. A computed
 * is never recomputed by inspecting it: its value is the one of its last change.
 *
 * `undefined` in a production build, and for a handle this module did not produce. The data behind
 * it is built only in development, so production keeps one `!== undefined` check per node creation
 * and nothing on the read or write path (`signal-graph-inspect.ts`). */
export function inspectNode(handle: object): NodeInspection | undefined {
  return devNodes?.inspect(handle);
}

/** Dev-only: the live nodes that were given a `name`, in creation order. Empty in a production
 * build. Unnamed nodes are reachable through the `sources`/`dependents` of {@link inspectNode}. */
export function getNamedNodes(): NodeRef[] {
  return devNodes?.named() ?? [];
}

/** Dev-only: call `listener` after every recorded change (a committed signal write, or a computed
 * evaluation), so a view of {@link inspectNode} knows when to refresh. Fires synchronously and
 * possibly mid-propagation: take the snapshot later (a microtask), outside the listener. Returns
 * the unsubscribe; a no-op in a production build. */
export function subscribeNodeChanges(listener: () => void): Dispose {
  return devNodes?.subscribe(listener) ?? (() => {});
}

/** Internal, dev-only (`render-cause.ts`): watch the running effect until its next run. */
export function watchRun(): ReturnType<NodeRegistry['watchRun']> | undefined {
  return currentReaction === null ? undefined : devNodes?.watchRun(currentReaction);
}

/** Internal, dev-only (`render-cause.ts`): the ids of the signals that the effect of `handle` reads. */
export function readSignalsOf(handle: object): ReadonlySet<number> {
  return devNodes?.readSignals(handle) ?? new Set();
}

/** Internal, for the `state()` of an element: run `fn` as the owner of the effects it creates, and add the
 * dispose of each to `disposers`. An effect in `unowned()` or in another effect is not one of them. */
export function ownEffects<T>(disposers: Dispose[], fn: () => T): T {
  const prev = currentOwner;
  currentOwner = { cleanups: disposers };
  try {
    return fn();
  } finally {
    currentOwner = prev;
  }
}

/** Internal, dev-only (`context.ts`): the signal `handle` holds the value of the context `key`. */
export function noteContextValue(handle: object, key: unknown): void {
  devNodes?.setContext(handle, key);
}

/** Dev-only: the signal runtime's propagation cost per turn, closed turns only: computeds
 * recomputed, effects run, flushes and the time spent inside the runtime (`ms`). A turn is the
 * synchronous run between the first signal activity and the next microtask checkpoint, so read it
 * after `await Promise.resolve()`. `undefined` in a production build, where nothing is measured
 * (`signal-propagation-meter.ts`). */
export function getPropagationStats(): PropagationStats | undefined {
  return devPropagation?.stats();
}

/** Dev-only: call `listener` with the new stats each time a turn closes. Runs from a microtask,
 * never mid-propagation. Returns the unsubscribe; a no-op in a production build. */
export function subscribePropagationStats(listener: (stats: PropagationStats) => void): Dispose {
  return devPropagation?.subscribe(listener) ?? (() => {});
}

/** Dev-only: forget every recorded turn. A no-op in a production build. */
export function resetPropagationStats(): void {
  devPropagation?.reset();
}

/** A signal's `refresh`: a signal is always current. Shared rather than one closure per signal. */
function refreshNothing(): void {}

// Dev-only: give each signal accessor a `toString` that throws, so a signal converted to a string
// (`${count}` in a template, `String(count)`) is a named error instead of function source text (see
// `bare-signal-read-check.ts`). The branch is a bare `process.env.NODE_ENV` read: only the bare
// expression is what bundlers statically replace, so only it lets a production build fold the
// branch and drop the module (`bare-signal-read-check.prod-bundle.node.test.ts` verifies this). It is
// `try`-wrapped rather than `typeof process`-guarded because Vite's dev server replaces the
// expression without defining a `process` global, so a `typeof` guard would switch the diagnostic
// off in exactly the browser dev loop it exists for. The one environment that reaches the `catch` is
// an unbundled consumer with no `process` at all (a no-build import map): it has no dev/production
// signal, so it gets no diagnostic. Any other error is rethrown.
//
// The same dev branch also wraps each accessor so a read at the top level of a `defineView`
// `state()` is reported (`top-level-signal-read-check.ts`). The wrapper replaces the accessor, so the
// production read path has no extra branch.
let guardAccessor: (<A extends object>(accessor: A, nameHandle?: object) => A) | undefined;
// Dev-only registry behind `inspectNode`/`getNamedNodes`/`subscribeNodeChanges`; assigned in the
// same dev branch, so a production bundle folds it away with `signal-graph-inspect.ts`.
let devNodes: NodeRegistry | undefined;
// Dev-only meter behind `getPropagationStats`; same branch, same fold in production.
let devPropagation: PropagationMeter | undefined;
try {
  if (process.env.NODE_ENV !== 'production') {
    const guardBareRead = createBareSignalReadGuard(getNodeName);
    const guardTopLevelRead = createTopLevelReadGuard(getNodeName, {
      get: () => currentObserver,
      // A disposed reaction: `subscribe()` ignores it exactly as it ignores `null`.
      sentinel: { disposed: true },
      set: (observer) => {
        currentObserver = observer as Reaction | null;
      },
    });
    guardAccessor = (accessor, nameHandle) => {
      const guarded = guardTopLevelRead(accessor, nameHandle);
      guardBareRead(guarded, nameHandle ?? guarded);
      return guarded;
    };
    const nodes = createNodeRegistry();
    const meter = createPropagationMeter();
    devNodes = nodes;
    devPropagation = {
      ...meter,
      measureFlush(drain) {
        try {
          meter.measureFlush(drain);
        } finally {
          nodes.flushed();
        }
      },
    };
  }
} catch (error) {
  if (typeof process !== 'undefined' || (error as Error | null)?.name !== 'ReferenceError') {
    throw error;
  }
}

let currentObserver: Reaction | null = null;
// Which reaction is currently running, for `onCleanup()` to attach to. Deliberately a separate
// variable from `currentObserver`: `currentObserver` answers "should a read right now be tracked
// as a dependency?" (nulled by `untrack()`), while `currentReaction` answers "which reaction's run
// is this?" (not nulled by `untrack()`: execution is still inside that reaction's run, just not
// tracking reads for this block). With a single variable, `onCleanup()` called inside an `untrack()`
// block would see `currentObserver === null` and throw "outside a tracked scope" even though the
// surrounding effect/computed is running.
let currentReaction: Reaction | null = null;
// What adopts an `effect()` created now: the running effect or computed, like `currentReaction`, except
// that `unowned()` clears it while leaving tracking and `onCleanup()` as they are, and that the
// `state()` of an element is an owner without being a reaction (`ownEffects`).
let currentOwner: Pick<Reaction, 'cleanups'> | null = null;
// Depth, not a boolean: batches nest, and effects must flush only when the outermost one exits.
let batchDepth = 0;
// Effects coloured stale during the current batch, deduplicated by identity until flush.
let pending = new Set<Effect>();
// The set a flush wave runs from: each wave swaps it with `pending`, so effects queued while the
// wave runs land in the other set, and runs this one (emptied afterwards) without copying it.
let waveSet = new Set<Effect>();
// Computeds that may have lost their last observer, waiting for `releaseUnobserved()`. A
// reaction re-run unlinks from all its sources before its body re-reads them, so a computed whose
// only observer is re-running has none for a moment; deciding once the outermost run has ended
// keeps it linked (and its cached value trusted) instead of releasing and re-linking it each run.
const releaseCandidates: Producer[] = [];
// Bumped by every committed signal write. A released computed that proved its value current at
// the current epoch skips re-checking its sources: nothing anywhere has been written since.
let writeEpoch = 0;

function subscribe(producer: Producer): void {
  const observer = currentObserver;
  if (observer) {
    // An effect that disposed itself mid-body is still `currentObserver` until the body
    // returns. Linking it again would hand every later-read producer a strong reference to a
    // terminal reaction that nothing will ever unlink (and make a write to that producer look like
    // a self-write cycle).
    if (observer.disposed) return;
    // A computed is both Reaction and Producer; `observer === producer` means it read its own
    // accessor while mid-recompute (`currentObserver` is only ever the one reaction executing now).
    if ((observer as Reaction | Producer) === producer) {
      throw new ReactiveCycleError(
        `${namedNoun('computed', observer.name)} read itself during its own computation`
      );
    }
    // Indirect/mutual cycle: the observer is reading a different producer that is itself
    // still mid-recompute, reachable only if execution cycled back into that producer's own `fn()`
    // (A→B→A, or a longer A→B→C→A). The direct check above never fires here because `currentObserver`
    // is the innermost reaction, not the re-entered one. Throw before mutating the graph.
    if (producer.computing) {
      throw new ReactiveCycleError(
        `${namedNoun('computed', producer.name)} was read during its own computation via a cycle` +
          ` through ${namedNoun('computed', observer.name)}`
      );
    }
    (producer.observers ??= new Set<Reaction>()).add(observer);
    observer.sources.add(producer);
  }
}

/** True when no reaction reads `producer` (its observer set is unallocated or empty). */
function isUnobserved(producer: Producer): boolean {
  return producer.observers === undefined || producer.observers.size === 0;
}

function unlink(reaction: Reaction): void {
  for (const src of reaction.sources) {
    if (src.observers?.delete(reaction) && src.observers.size === 0 && src.linked === true) {
      releaseCandidates.push(src);
    }
  }
  reaction.sources.clear();
}

/** Release every candidate computed that is still unobserved, unless a reaction is
 * running, in which case the end of the outermost run does it (see `releaseCandidates`). */
function releaseUnobserved(): void {
  if (currentReaction !== null) return;
  // Releasing a node can make its own sources candidates; the loop reaches them as the array grows.
  for (let i = 0; i < releaseCandidates.length; i++) {
    const node = releaseCandidates[i] as ComputedNode;
    if (node.linked && !node.disposed && isUnobserved(node)) releaseComputed(node);
  }
  releaseCandidates.length = 0;
}

/** Unlink an unobserved computed from its sources so they stop retaining it. A node whose
 * value is current keeps it, with the source versions it was computed from, so its next read
 * recomputes only if one of them changed; a stale node drops its sources and recomputes on read.
 * Its `onCleanup()` cleanups are left for that recompute (or `dispose`), as for a linked node. */
function releaseComputed(node: ComputedNode): void {
  const current = node.state === CLEAN;
  node.linked = false;
  node.checkedAt = -1;
  node.sourceVersions = current ? Array.from(node.sources, (src) => src.version) : undefined;
  node.state = current ? CHECK : DIRTY;
  for (const src of node.sources) {
    if (src.observers?.delete(node) && src.observers.size === 0 && src.linked === true) {
      releaseCandidates.push(src);
    }
  }
  if (!current) node.sources.clear();
}

/** Link a released computed back into its sources once a read has proved its cached value current
 * and an observer reads it, re-linking any released source computed on the way. A released source
 * released current (it holds `sourceVersions`) was proved current by the same check, at the same
 * epoch, and is attached in turn. A source released stale (in practice one that failed and is
 * caught downstream) has no sources to relink, so it is refreshed instead: the recompute links it
 * into its own sources, and a failure leaves it DIRTY and `failed`, so its next read rethrows and
 * later writes are still forwarded. */
function attach(node: ComputedNode): void {
  node.linked = true;
  node.sourceVersions = undefined;
  node.state = CLEAN;
  for (const src of node.sources) {
    (src.observers ??= new Set<Reaction>()).add(node);
    if (src.linked !== false || (src as ComputedNode).disposed) continue;
    const released = src as ComputedNode;
    if (released.sourceVersions !== undefined) {
      attach(released);
    } else {
      try {
        released.refresh();
      } catch {
        // Recorded by `refresh`; the node's own next read rethrows it.
      }
    }
  }
}

/** The one way cleanups run: clear and run a reaction's `onCleanup()`-registered cleanups in
 * registration order, then `returned`, the cleanup an effect's body returned. Shared by `effect()`
 * (before each re-run and on dispose) and `computed()` (before each recompute and on dispose).
 *
 * Every cleanup runs, also after one threw: the list holds the disposes of the effects this scope
 * owns, and nothing else can stop those. The errors are thrown afterwards (a single one as-is,
 * several as an `AggregateError`). Cleared before running, so none runs twice and a cleanup that
 * itself calls `onCleanup()` never extends this list.
 *
 * They run untracked and unowned. Another reaction may be running (it disposed this one, read this
 * computed, or its write caused the flush), and what a cleanup reads, writes or creates is no part of
 * that reaction's run. */
function runCleanups(reaction: Reaction, returned?: Dispose): void {
  let fns = reaction.cleanups;
  if (fns.length > 0) fns = fns.splice(0);
  else if (returned === undefined) return;
  const count = fns.length;
  let errors: unknown[] | undefined;
  const prevObserver = currentObserver;
  const prevOwner = currentOwner;
  currentObserver = null;
  currentOwner = null;
  for (let i = 0; i <= count; i++) {
    try {
      (i < count ? fns[i] : returned)?.();
    } catch (err) {
      (errors ??= []).push(err);
    }
  }
  currentObserver = prevObserver;
  currentOwner = prevOwner;
  if (errors === undefined) return;
  throw errors.length === 1
    ? errors[0]
    : new AggregateError(errors, `${errors.length} cleanups threw`);
}

/**
 * Register `fn` to run before the *next* run of the currently-executing effect or computed, and
 * on that reaction's dispose. Works alongside `effect()`'s return-a-cleanup-function convention;
 * the two compose: when a reaction both returns a cleanup
 * and calls `onCleanup()` one or more times, all registered `onCleanup()` cleanups run first (in
 * registration order), then the returned cleanup runs last (see `effect()`'s `run()`).
 *
 * Unlike the return-value convention, `onCleanup()` composes: a helper function called from
 * inside an effect body (or nested helpers calling helpers) can each register their own cleanup
 * without threading a return value back up to the top of the body.
 *
 * Throws if called outside any tracked scope (no effect or computed is currently running): fail
 * loud rather than silently drop a cleanup no one will ever run. Resolves the enclosing reaction
 * via `currentReaction`, not `currentObserver`: unlike dependency tracking, "which reaction is
 * this cleanup for" stays answered even inside an `untrack()` block.
 */
export function onCleanup(fn: Dispose): void {
  if (!currentReaction) {
    throw new Error(
      '[SB206] onCleanup() called outside a tracked scope (no effect or computed is running). ' +
        'See: https://docs.statebloom.dev/diagnostics/#cleanup-outside-scope.'
    );
  }
  currentReaction.cleanups.push(fn);
}

// Resolve a CHECK by refreshing each source in turn: a source that truly changed promotes this
// reaction to DIRTY (via `recompute`'s observer bump), at which point verification can stop.
// `swallowFailures` (computeds): a source whose refresh throws also promotes the reaction to
// DIRTY, because whether that error matters is for the computed's own `fn` to decide when it
// re-reads the source (it may catch it); verification runs outside `fn`. An effect lets the error
// propagate instead (it must keep its previous run when verification fails).
function verifySources(reaction: Reaction, swallowFailures = false): void {
  for (const src of Array.from(reaction.sources)) {
    try {
      src.refresh();
    } catch (err) {
      if (!swallowFailures) throw err;
      reaction.state = DIRTY;
    }
    if (reaction.state === DIRTY) return;
  }
}

// The CHECK of a released computed: no write reached it while it was unlinked, so compare
// each source's version with the one its cached value was computed from. Like
// `verifySources(node, true)`, a source whose refresh throws marks it DIRTY for `fn` to judge.
function verifyReleased(node: ComputedNode): void {
  const epoch = writeEpoch;
  if (node.checkedAt === epoch) return;
  const versions = node.sourceVersions;
  if (versions === undefined) {
    node.state = DIRTY;
    return;
  }
  const sources = Array.from(node.sources);
  for (let i = 0; i < sources.length; i++) {
    const src = sources[i] as Producer;
    try {
      src.refresh();
    } catch {
      node.state = DIRTY;
      return;
    }
    if (src.version !== versions[i]) {
      node.state = DIRTY;
      return;
    }
  }
  node.checkedAt = epoch;
}

// True while `flush()` is draining. A write made by a running effect then only enqueues; the
// outer drain picks it up after the current wave instead of re-entering `flush()`.
let flushing = false;
// Upper bound on drain waves per `flush()`; a graph still unsettled after this many is a cycle.
const MAX_FLUSH_WAVES = 10_000;

/**
 * Run every queued effect. Effects queued by a write made inside an effect run after every effect
 * already queued (FIFO per wave); `flush()` never re-enters itself, and effects are not
 * topologically sorted. Errors thrown by effects are collected and rethrown once the queue drains
 * (a single error as-is, several as an `AggregateError`).
 *
 * A graph still unsettled after {@link MAX_FLUSH_WAVES} waves throws `ReactiveCycleError` naming
 * the effects of the wave that would have run next. No node state and nothing in `pending` is
 * touched, so those effects stay queued and the next `flush()` (any later write) re-enters the
 * cycle: **every later write throws again until the cycle is broken.**
 */
function flush(): void {
  if (flushing) return;
  flushing = true;
  try {
    // Dev only: counts and times the drain (see `signal-propagation-meter.ts`).
    if (devPropagation === undefined) drainEffects();
    else devPropagation.measureFlush(drainEffects);
  } finally {
    flushing = false;
  }
}

/** The body of {@link flush}. `countEffects` is the dev meter's per-wave counter. */
function drainEffects(countEffects?: (n: number) => void): void {
  const errors: unknown[] = [];
  // Names of the effects that threw, in the same order as `errors`; unnamed effects are
  // skipped, so an all-unnamed run gets a message with no effect list.
  const failedNames: string[] = [];
  let waves = 0;
  // A running effect may itself write a signal and queue more effects; drain until stable.
  while (pending.size > 0) {
    if (waves === MAX_FLUSH_WAVES) {
      const names = Array.from(pending, (e) => e.name).filter((n) => n !== undefined);
      const suffix = names.length > 0 ? ` (effects: ${names.join(', ')})` : '';
      const cycle = new ReactiveCycleError(
        `reactive graph did not settle after ${MAX_FLUSH_WAVES} flush waves${suffix}`
      );
      if (errors.length > 0) {
        throw new AggregateError(
          [...errors, cycle],
          `${errors.length} effects threw during signal notification and the graph did not settle`
        );
      }
      throw cycle;
    }
    waves++;
    const runnable = pending;
    pending = waveSet;
    waveSet = runnable;
    countEffects?.(runnable.size);
    for (const eff of runnable) {
      // One effect throwing must not stop its siblings from seeing this change, or from ever
      // running again (the value is already committed by the time notification starts).
      try {
        eff.run();
      } catch (err) {
        errors.push(err);
        if (eff.name !== undefined) failedNames.push(eff.name);
      }
    }
    runnable.clear();
  }
  if (errors.length === 1) throw errors[0];
  if (errors.length > 1) {
    const suffix = failedNames.length > 0 ? ` (effects: ${failedNames.join(', ')})` : '';
    throw new AggregateError(
      errors,
      `${errors.length} effects threw during signal notification${suffix}`
    );
  }
}

/**
 * Create a writable {@link Signal} seeded with `initial`. Reading it (calling it, or `.get()`)
 * inside a running effect/computed subscribes that reaction; `.set()` marks subscribers dirty and
 * flushes affected effects (see `flush()` above), skipping the write entirely when the new value is
 * unchanged under `options.equals` (default `Object.is`).
 */
export function signal<T>(initial: T, options?: SignalOptions<T>): Signal<T> {
  let value = initial;
  const producer: Producer = {
    observers: undefined,
    refresh: refreshNothing,
    version: 0,
    // exactOptionalPropertyTypes: only set `name` when actually provided.
    ...(options?.name !== undefined ? { name: options.name } : {}),
  };

  const read = (() => {
    subscribe(producer);
    return value;
  }) as Signal<T>;

  read.get = read; // the accessor itself, not one more closure per signal
  read.set = (next: T): void => {
    if (isUnchanged(next, value, options)) return;
    // `currentObserver` is the reaction executing right now: if it is subscribed to this signal it
    // is writing a signal it also reads, and the lazy DIRTY guard in `markStale` would otherwise
    // no-op this re-entrant colouring, letting the effect "succeed" having done something undefined.
    // Detected before the value is committed, so the throw leaves the signal and every derivation of
    // it agreeing on the pre-write value, instead of committing it and abandoning the observers after
    // the offender uncoloured.
    const observers = producer.observers;
    if (currentObserver !== null && observers?.has(currentObserver) === true) {
      throw new ReactiveCycleError(
        `${namedNoun('effect', currentObserver.name)} wrote to a signal it reads, during its own run`
      );
    }
    value = next;
    producer.version++;
    writeEpoch++;
    // Wrap the propagation as an implicit batch of one so a lone write stays eager (flushes here),
    // while a write nested in a user `batch` defers to the outermost flush.
    batchDepth++;
    try {
      // The live set, not a copy: `markStale` only colours and queues (no effect body, computed
      // `fn` or cleanup runs before the `flush()` below), so nothing subscribes or unsubscribes
      // while this loop runs.
      if (observers !== undefined) for (const obs of observers) obs.markStale(DIRTY);
    } finally {
      batchDepth--;
      if (batchDepth === 0) flush();
    }
  };
  read.peek = (): T => value;
  const accessor = guardAccessor === undefined ? read : guardAccessor(read);
  if (options?.name !== undefined) nodeHandles.set(accessor, options.name);
  devNodes?.trackSignal(accessor, producer);
  return accessor;
}

/**
 * Lazy, pull-based, Object.is-memoized derived value. On an upstream write it only colours itself
 * dirty and forwards a CHECK to its own subscribers; it does not recompute. The recompute happens
 * the next time it is read, and only re-notifies subscribers if the new value differs, which is what
 * stops a diamond from double-firing. Returns a callable accessor carrying a `dispose`.
 *
 * Its sources hold it only while an effect or another observed computed reads it: once the
 * last observer is disposed or stops reading it, the sources release it, so it needs no `dispose()`
 * to be collected. Read again after that, it recomputes only if a source changed in the meantime.
 *
 * `fn` should only derive. If it does write a signal it has read (under `untrack()`, or through an
 * effect its write wakes), it runs again until it returns the value for what is committed; one that
 * never settles throws `ReactiveCycleError` after 10,000 runs.
 */
export function computed<T>(fn: () => T, options?: SignalOptions<T>): Computed<T> {
  // Dev only: records each evaluation for `inspectNode` (see `signal-graph-inspect.ts`).
  const probe = devNodes?.computedProbe(fn);
  const probed = probe === undefined ? fn : probe.compute;
  // Dev only: counts and times each evaluation (see `signal-propagation-meter.ts`).
  const meter = devPropagation;
  const compute = meter === undefined ? probed : () => meter.measureCompute(probed);
  let value: T;
  // The very first recompute has no prior value to compare against: `value` is not yet assigned.
  // A custom `equals` may assume both arguments are real `T`s (e.g. `(a, b) => a.id === b.id`), so
  // the first recompute must always accept `next` unconditionally rather than run it through
  // `isUnchanged` against an undefined placeholder.
  let hasValue = false;
  // Set when a refresh threw, cleared by the next successful refresh or forwarded notification;
  // see `markStale` below.
  let failed = false;
  // Set when a tracked read of this node threw: the reader may have caught the error (a
  // computed falling back, an effect body), so what it holds derives from the failure, not from
  // `value`. The next successful recompute then counts as a change even when it equals `value`: the
  // version bump and the observer promotion are how a linked reader's CHECK and a released reader's
  // version check learn of the recovery. Verification never sets it: an effect that only failed
  // while verifying keeps its last run, which recovering to `value` must not re-run. Unlike
  // `failed`, only a successful recompute clears it.
  let errored = false;
  // Set when a write reaches this node while it computes or checks its sources: it then holds, or is
  // about to hold, a value from before that write. `refresh` runs it again, as `staleDuringRun` does
  // for an effect.
  let staleDuringRun = false;

  const recompute = (): void => {
    // Mirrors effect()'s run() shape: registered cleanups from the previous recompute run first,
    // then the reaction detaches from its (possibly stale) prior sources before re-tracking.
    runCleanups(node);
    unlink(node);
    node.linked = true; // the reads in `fn` below link it into its sources
    node.sourceVersions = undefined;
    const prevObserver = currentObserver;
    const prevReaction = currentReaction;
    const prevOwner = currentOwner;
    currentObserver = node;
    currentReaction = node;
    currentOwner = node;
    staleDuringRun = false;
    node.computing = true; // mark this node as on-stack for the duration of fn()
    let next: T;
    try {
      next = compute();
    } finally {
      currentObserver = prevObserver;
      currentReaction = prevReaction;
      currentOwner = prevOwner;
      node.computing = false;
      // A computed with nothing observing it (read outside any effect, or checked by a
      // released computed downstream) is released once the outermost run has ended.
      if (isUnobserved(node)) releaseCandidates.push(node);
    }
    if (staleDuringRun) return; // superseded: `refresh` runs `fn` again, observers see only the result
    if (!hasValue || errored || !isUnchanged(next, value, options)) {
      value = next;
      hasValue = true;
      node.version++;
      // Our value truly changed, or replaces a failure a reader saw (see `errored`): promote CHECK
      // observers to DIRTY so they recompute on next read. A CLEAN observer is promoted through
      // `markStale` instead: a bare write would leave a non-CLEAN reaction that was never
      // queued, and `markStale` only queues on the CLEAN->stale transition, so it could never be
      // notified again. An effect whose CHECK verification threw is exactly that: CLEAN yet still
      // linked to this not-yet-refreshed node.
      if (node.observers !== undefined) {
        for (const obs of node.observers) {
          if (obs.state === CLEAN) obs.markStale(DIRTY);
          else obs.state = DIRTY;
        }
      }
    }
    errored = false;
  };

  const node: ComputedNode = {
    sources: new Set<Producer>(),
    observers: undefined,
    state: DIRTY,
    cleanups: [],
    checkedAt: -1,
    // Set once `read.dispose()` has run. `unlink()` alone only protects a CLEAN node at dispose
    // time (it is not in any producer's `observers`, so a later write can never reach it). If an
    // upstream write lands before dispose, colouring this node DIRTY/CHECK while it is still linked,
    // `unlink()` does not help: the next `read()` sees `state !== CLEAN` and calls `refresh()` →
    // `recompute()`, which re-subscribes to every source and would resurrect a "disposed" computed.
    // This flag makes disposal terminal regardless of ordering.
    disposed: false,
    linked: false,
    sourceVersions: undefined,
    version: 0,
    // exactOptionalPropertyTypes: only set `name` when actually provided.
    ...(options?.name !== undefined ? { name: options.name } : {}),
    markStale(next: NodeState): void {
      // A disposed node must never re-colour, even if reached indirectly (e.g. a downstream
      // observer's `verifySources` still holds a reference to it); see `disposed` above.
      if (node.disposed) return;
      if (node.computing) staleDuringRun = true;
      // `failed`: our last refresh threw and left us DIRTY while the downstream reaction that
      // pulled us still ran to completion and reset itself CLEAN. `state < next` alone would then
      // be false for every later write (DIRTY is already the ceiling), so the CHECK would never
      // reach that reaction again and the graph would wedge. A failed node therefore
      // forwards once more; a successful refresh clears the flag.
      if (node.state < next || failed) {
        failed = false;
        if (node.state < next) node.state = next;
        // Forward as CHECK only: observers must not trust that our value changed until we recompute.
        // The live set, not a copy: as in a signal's `set`, `markStale` runs no user code, so the
        // set cannot change while this loop runs.
        if (node.observers !== undefined)
          for (const obs of node.observers) obs.markStale(CHECK, node);
      }
    },
    refresh(): void {
      if (node.disposed) return; // see `disposed` above: never recompute a disposed node
      if (node.computing) {
        throw new ReactiveCycleError(
          `${namedNoun('computed', node.name)} was read during its own computation`
        );
      }
      try {
        let runs = 0;
        do {
          if (runs++ === MAX_FLUSH_WAVES) {
            staleDuringRun = false;
            throw new ReactiveCycleError(
              `${namedNoun('computed', node.name)} still wrote to a signal it reads after ${MAX_FLUSH_WAVES} runs`
            );
          }
          if (node.state === CHECK) {
            // maybe-dirty: may promote us to DIRTY. A released node was told of no write, so it
            // compares its sources' versions instead. Neither throws, so the flag needs no `finally`.
            staleDuringRun = false;
            node.computing = true;
            if (node.linked) verifySources(node, true);
            else verifyReleased(node);
            node.computing = false;
          }
          if (node.state === DIRTY) recompute();
        } while (staleDuringRun);
      } catch (err) {
        // Stay DIRTY/CHECK so the next read re-evaluates (and re-throws) rather than serving a stale
        // value, but remember the failure so `markStale` still notifies subscribers.
        failed = true;
        if (staleDuringRun) {
          // The run failed on a value its own write replaced: tell the readers of the failure.
          staleDuringRun = false;
          node.markStale(DIRTY);
        }
        throw err;
      }
      failed = false;
      // A released node is not notified of writes, so it stays CHECK: each read re-checks it.
      node.state = node.linked ? CLEAN : CHECK;
    },
  };

  const read = (() => {
    // A disposed computed returns its last value, stale, forever: no subscribe, no refresh. See
    // `disposed` above and `read.dispose` below.
    if (node.disposed) return value;
    subscribe(node);
    if (node.state !== CLEAN) {
      try {
        node.refresh();
        // Read by an observer while released, and proved current: link it back.
        if (!node.linked && !isUnobserved(node)) attach(node);
      } catch (err) {
        if (currentObserver !== null) errored = true; // a reader saw the failure; see `errored`
        throw err;
      } finally {
        releaseUnobserved();
      }
    }
    return value;
  }) as Computed<T>;
  read.get = read; // the accessor itself, not one more closure per computed
  read.peek = (): T => untrack(read);
  read.dispose = () => {
    // Detach from all current dependencies; later upstream writes are then ignored (per the
    // `Computed.dispose` doc contract), including one that already coloured this node DIRTY/CHECK
    // before dispose ran: `disposed` makes that terminal, and resetting `state` to CLEAN clears any
    // stale colour so nothing downstream mistakes this node for still-pending work.
    node.disposed = true;
    staleDuringRun = false; // disposed by its own `fn`: this run is the last
    node.state = CLEAN;
    node.linked = false;
    node.sourceVersions = undefined;
    unlink(node);
    releaseUnobserved();
    runCleanups(node); // last: it rethrows what a cleanup throws
  };
  const accessor = guardAccessor === undefined ? read : guardAccessor(read);
  if (options?.name !== undefined) nodeHandles.set(accessor, options.name);
  probe?.bind(accessor, node);
  return accessor;
}

/**
 * The node of one {@link effect}. A class, so that the methods are shared: a page has an effect for every
 * element that renders.
 */
class Effect implements Reaction {
  readonly cleanups: Dispose[] = [];
  disposed = false;
  readonly name?: string;
  readonly sources = new Set<Producer>();
  state: NodeState = DIRTY; // force the initial run
  /** What the last run of `#fn` returned, until it is run. */
  #cleanup: Dispose | undefined;
  readonly #fn: () => void | Dispose;
  /** See {@link RenderEffect}. An `effect()` reports that error to the write and keeps its last run. */
  readonly #bodyGetsSourceErrors: boolean;
  /** `#fn` (or its cleanups) is executing now. */
  #running = false;
  /**
   * The strongest colour something gave this effect while it was running (CLEAN = none). `markStale`
   * cannot queue it (it is not CLEAN), so `run`'s `finally` re-queues it at that same severity. Without
   * this, an effect that writes a source of its own computed ends CLEAN with that computed DIRTY and is
   * never notified again. The severity matters: a CHECK is verified by refreshing sources, which a plain
   * signal never does, so a DIRTY write to a signal the effect read (an `untrack` callback normalizing
   * its own dependency) must not be demoted to CHECK or the effect would end CLEAN on a value it never
   * observed.
   */
  #staleDuringRun: NodeState = CLEAN;
  /**
   * The computeds whose source a write of this run changed, each with its version from before: the one
   * the run read. When the run reads or peeks such a computed again, that brings it up to date, and the
   * CHECK would find nothing stale. Created by the first such write only.
   */
  #readVersions: Array<readonly [Producer, number]> | undefined;
  /**
   * The effect owes a run of `#fn` it has not completed. Set while `#fn` is mid-flight, so a throwing
   * `#fn` (which already tore down its previous run: cleanups, links) is retried; a CHECK that verifies
   * "nothing actually changed" is only a valid reason to skip the body when the last execution completed
   * against the cached values; a computed recovering to its pre-error value is Object.is-equal, yet the
   * effect never observed it. An effect that merely failed while *verifying* (nothing torn down) keeps
   * its run, unless a source had already changed in that verification: it ends CLEAN, that change is
   * consumed, and the failing computed recovering to its pre-error value would otherwise verify as
   * "nothing changed".
   */
  #lastRunFailed = false;

  constructor(
    fn: () => void | Dispose,
    { bodyGetsSourceErrors = false, name }: { bodyGetsSourceErrors?: boolean } & NamedNodeOptions
  ) {
    this.#fn = fn;
    this.#bodyGetsSourceErrors = bodyGetsSourceErrors;
    // exactOptionalPropertyTypes: only set `name` when actually provided.
    if (name !== undefined) this.name = name;
  }

  /** The first run. */
  start(): void {
    try {
      this.run();
    } catch (err) {
      // The first run linked the effect to the signals it read, then threw before the caller ever
      // received it. Nothing else could unlink it, so every later set() on those signals would
      // re-run and re-throw it. Fully tear it down, then re-throw so the
      // effect-creation failure still surfaces to the caller.
      this.dispose();
      throw err;
    }
    // The first run happens outside any flush; run what it queued (including this effect, if it
    // wrote a source of its own computed). Not inside a `batch()`: that flush belongs to the batch.
    if (batchDepth === 0 && pending.has(this)) {
      try {
        flush();
      } catch (err) {
        // An effect that cycles at creation is disposed rather than left as a queued zombie that
        // would make every later write throw.
        this.dispose();
        throw err;
      }
    }
  }

  rerun(): void {
    devNodes?.noteRerun(this);
    batch(() => this.markStale(DIRTY));
  }

  markStale(next: NodeState, from?: Producer): void {
    if (this.disposed) return;
    if (this.state < next) {
      if (this.state === CLEAN) pending.add(this); // schedule once, on first colouring
      this.state = next;
    } else if (this.#running) {
      if (next > this.#staleDuringRun) this.#staleDuringRun = next;
      if (from) (this.#readVersions ??= []).push([from, from.version]);
    }
  }

  run(): void {
    // A sibling effect notified earlier in the same flush may have disposed this one; the
    // pre-notify `pending` snapshot can't see that, so re-check liveness here.
    if (this.disposed) return;
    // `this.state = CLEAN` must run even when `#fn()` throws: otherwise the effect is
    // left DIRTY while no longer in `pending`, and `markStale` (which only schedules on the
    // CLEAN→stale transition) can never reach it again, so a single throw would wedge it forever.
    // The finally re-clears state *after* the observer restore below; the exception still
    // propagates so `flush()` can aggregate it. Guarded behind the `disposed` early-return above,
    // so a disposed effect is never resurrected to CLEAN.
    this.#running = true;
    try {
      if (this.state === CHECK) {
        try {
          verifySources(this, this.#bodyGetsSourceErrors);
        } catch (err) {
          // verifySources may have raised the state to DIRTY; widen past the CHECK narrowing.
          if ((this.state as NodeState) === DIRTY) this.#lastRunFailed = true; // see `#lastRunFailed`
          throw err;
        }
      }
      if (this.state === DIRTY || this.#lastRunFailed) this.#runBody();
    } finally {
      this.#running = false;
      this.state = CLEAN;
      if (this.#staleDuringRun !== CLEAN) {
        const severity = this.#readVersions?.some(([src, version]) => src.version !== version)
          ? DIRTY
          : this.#staleDuringRun;
        this.#staleDuringRun = CLEAN;
        this.#readVersions = undefined;
        this.markStale(severity); // queue another run to observe the in-run write
      }
      // Computeds this run (or its cleanups) stopped observing, now that it has ended.
      releaseUnobserved();
      // Disposal during this very run released only what `dispose` could see: cleanups
      // registered before it. Whatever the run acquired afterwards (`onCleanup()` calls after
      // the disposal point, the cleanup it returned) has no later owner, so release it now.
      if (this.disposed) this.#release();
    }
  }

  #runBody(): void {
    this.#lastRunFailed = true; // cleared below, only once `#fn` has returned
    this.#release();
    if (this.disposed) return; // the cleanup stopped this effect: do not re-run the body
    unlink(this);
    this.#readVersions = undefined; // of the previous run's reads
    const prevObserver = currentObserver;
    const prevReaction = currentReaction;
    const prevOwner = currentOwner;
    currentObserver = this;
    currentReaction = this;
    currentOwner = this;
    try {
      // TS allows a `void`-typed callback to return anything (the value is just ignored),
      // so an ordinary expression-bodied effect (e.g. `() => arr.push(x)`) returns a
      // number, not undefined. Only a genuine function return is a cleanup.
      const fn = this.#fn;
      const result = fn();
      this.#cleanup = typeof result === 'function' ? result : undefined;
      this.#lastRunFailed = false;
    } finally {
      currentObserver = prevObserver;
      currentReaction = prevReaction;
      currentOwner = prevOwner;
    }
  }

  dispose(): void {
    this.disposed = true;
    unlink(this);
    pending.delete(this);
    releaseUnobserved();
    this.#release();
  }

  /**
   * Runs everything the effect currently owns: `onCleanup()` registrations in order, then the
   * returned cleanup. The returned cleanup is taken before anything runs, so each cleanup executes
   * at most once even when one throws or calls this effect's own `stop()`. An error then propagates
   * (replacing a body error of the same run, as a throwing `dispose()` does at creation).
   */
  #release(): void {
    const returned = this.#cleanup;
    this.#cleanup = undefined;
    runCleanups(this, returned);
  }
}

/**
 * Run `fn` immediately, tracking signal reads; re-run whenever a read dependency changes.
 * Dependencies are re-tracked each run (stale ones pruned). `fn` may return a cleanup, which runs
 * right before the next re-run and on dispose (the Solid/Preact/React effect-cleanup convention),
 * for per-run resources (listeners, timers, subscriptions) that a re-run would otherwise leak.
 * `fn` (or anything it calls) may also register additional cleanups via `onCleanup()`; those run
 * first, in registration order, then the returned cleanup runs last (see `run()` below); the two
 * conventions compose.
 * Returns a dispose that runs the pending cleanups and detaches the effect from its dependencies.
 *
 * A run that throws leaves the effect subscribed to what it read before the throw, and the throw is
 * reported by the write that triggered it. The effect is retried by the next notification that
 * reaches it, including a computed it read recovering to the very value it had before it threw:
 * equality with that cache cannot vouch for a run that never completed.
 *
 * A write the run itself makes, under `untrack()`, to a signal it read re-runs the
 * effect once to observe the committed value; a write that never settles is bounded by the flush-wave
 * limit and surfaces as `ReactiveCycleError`, also at creation.
 *
 * An effect may dispose itself from inside its own run. Disposal is terminal for that run too: reads
 * after it do not re-subscribe, and what the run registered afterwards (`onCleanup()` calls, the
 * returned cleanup) is released as soon as the run finishes, exactly once.
 *
 * A cleanup that throws does not keep the others from running, nor the effects this one owns from
 * being disposed. Its error then reaches whoever ran the cleanups: the caller of the dispose, or the
 * write that caused the re-run, whose body does not run until the next notification. Cleanups run
 * untracked: an effect whose body disposes another one does not subscribe to what the cleanups read.
 *
 * An effect created while another effect or computed is running is owned by it, like a scope:
 * it is disposed before that parent's next run and when the parent is disposed, so an
 * effect created in an effect body never outlives the run that created it. Its dispose is
 * registered on the parent exactly like an `onCleanup()` (and is harmless to call earlier by
 * hand). An effect created while the `state()` of a `defineView` element runs is owned by that element
 * in the same way: it is disposed when the element is removed. A move does not dispose it, and it does not
 * start again when the element comes back. When the effect's lifetime belongs to something else (an
 * element's connection, a controller's `hostConnected`/`hostDisconnected`, an entry of a keyed
 * collection), create it under {@link unowned} and dispose it yourself.
 *
 * `options.name` labels this effect for {@link getNodeName} and for the `ReactiveCycleError`/
 * aggregated-notification error messages above; see {@link NamedNodeOptions}. `effect` has no
 * `equals` concept (nothing to compare divergently across runs), so it takes the narrower
 * `NamedNodeOptions` rather than the full `SignalOptions<T>`.
 */
export function effect(fn: () => void | Dispose, options?: NamedNodeOptions): Dispose {
  const reaction = new Effect(fn, options ?? {});
  const dispose = (): void => reaction.dispose();
  if (options?.name !== undefined) nodeHandles.set(dispose, options.name);
  devNodes?.trackEffect(dispose, reaction);
  reaction.start();
  // Owned by the reaction that was running when it was created; see the doc comment above.
  currentOwner?.cleanups.push(dispose);
  return dispose;
}

/**
 * Internal, for `defineView`: an {@link effect} that the element holds itself, without an owner. It can run
 * again although nothing it read has changed. Checking its sources never throws to the write: the body reads
 * the failing source again, so the error arises where the element contains it.
 */
export interface RenderEffect {
  dispose(): void;
  /** Run the body again, at once or when the running batch ends. */
  rerun(): void;
  /** Run the body for the first time. */
  start(): void;
}

/** See {@link RenderEffect}. */
export function renderEffect(fn: () => void): RenderEffect {
  const reaction = new Effect(fn, { bodyGetsSourceErrors: true });
  devNodes?.trackEffect(reaction, reaction);
  return reaction;
}

/**
 * Coalesce all signal writes made synchronously inside `fn` into a single effect flush at the end.
 * Nests: the flush fires only when the outermost batch exits. Outside a batch, writes stay eager.
 *
 * When `fn` throws, the effects of the writes it made still run, then its error is rethrown. When one
 * of those effects throws too, both errors arrive as an `AggregateError`, the one of `fn` first.
 */
export function batch<T>(fn: () => T): T {
  batchDepth++;
  let result: T;
  try {
    result = fn();
  } catch (err) {
    batchDepth--;
    if (batchDepth === 0) {
      try {
        flush();
      } catch (flushErr) {
        throw new AggregateError([err, flushErr], 'batch() and an effect of its writes threw');
      }
    }
    throw err;
  }
  batchDepth--;
  if (batchDepth === 0) flush();
  return result;
}

/** Run `fn` without subscribing the running effect/computed to any signal read inside it. Only
 * suppresses *tracking* (`currentObserver`); it deliberately does not affect `currentReaction`,
 * so `onCleanup()` called from inside `fn` still attaches to the enclosing effect/computed. You
 * are still conceptually inside that reaction's run; you have just opted out of tracking reads
 * for this block. */
export function untrack<T>(fn: () => T): T {
  const prev = currentObserver;
  currentObserver = null;
  try {
    return fn();
  } finally {
    currentObserver = prev;
  }
}

/**
 * Run `fn` with no owner: an {@link effect} it creates is not adopted by the effect or computed that
 * is running, nor by the element whose `state()` is, so it lives until its own dispose is called. For
 * effects whose lifetime something else manages (an element's connection, a controller's
 * `hostConnected`/`hostDisconnected` pair, one entry of a keyed collection) when that code can run
 * inside another effect (an element connected by a parent's render, a callback invoked from an
 * effect). Shared code that is created on first use needs it too: when that first use is in a `state()`,
 * its effect would otherwise stop with that one element. Only ownership changes: reads inside `fn` are
 * still tracked (wrap them in {@link untrack} if they should not be), and `onCleanup()` still attaches
 * to the running reaction.
 */
export function unowned<T>(fn: () => T): T {
  const prev = currentOwner;
  currentOwner = null;
  try {
    return fn();
  } finally {
    currentOwner = prev;
  }
}
