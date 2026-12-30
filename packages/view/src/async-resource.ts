// `createAsyncResource()`: an async-resource primitive for the REST/`apiFetch` path, built on
// `createAbortHandle` (./abort-handle). The abort handle covers cancellation; this adds the state
// around it that each abortable fetch otherwise writes by hand: a `loading` flag, an `error` slot,
// and the `if (!signal.aborted)` finally-guard (callers include
// `mountAuditLogView` and `TemplateFormElement`).
//
// Why this is not `createResource`, and when not to use it
// A general `createResource()` is rejected at the
// `signals.ts` core layer: `@statebloom/store`'s projection/sync layer (streamed projections,
// optimistic overlays) is the async-data answer for synced entities, and a second competing async
// primitive there would blur the "server state comes from sync or API abstractions" boundary
// (a design boundary of the application layer). This primitive covers the one narrow case that rejection leaves open: a one-off,
// non-kernel async call inside a view that wants its status, data and error without
// hand-written signals per call site. It is a userland helper built on `signal` +
// `createAbortHandle`, not a new core reactive primitive and not a sync mechanism.
//
//   - Use a kernel-backed projection for anything that is synced, durable, or shared: the
//     replicated read-and-mutate path already provides `{loading, error}` and keeps the optimistic
//     story in one place.
//   - Use `createAsyncResource` only for the REST/mutation path: a cursor-paginated audit feed, a
//     one-shot `GET` of detail a form edits locally, a fire-and-forget command; data that is
//     fetched imperatively and is never part of a sync shape.
//
// It is generic over the fetch function (`(signal) => Promise<T>`) and knows nothing about HTTP or
// specific fetch clients; the application layer owns that. Auto-refetch on a dependency signal
// change is not a dedicated method: read the dependency in an `effect`, e.g.
// `effect(() => { const id = dep(); void resource.run((s) => apiFetch(url(id), { signal: s })); })`.
// Each `run()` cancels the prior in-flight request (via `createAbortHandle().renew()`), so that
// composition gives "re-fetch and cancel the previous request when a dependency changes" with no
// extra machinery. Call sites whose trigger already owns an effect/subscription (a workspace-store
// bridge) or a non-signal lifecycle (`FormAssociatedElement.configurationChanged`) call `run()`
// imperatively instead.

import type { AsyncState } from '@statebloom/core';
import { createAbortHandle } from './abort-handle.js';
import { batch, readonly, signal, untrack, type ReadonlySignal } from './signals.js';

/** Per-`run()` options. */
export interface AsyncRun {
  /**
   * Handler for a failure of this run: invoked in the catch after the `error`
   * signal is set and before the run settles, scoped to this run's abort token. This is where a
   * call site does its failure-path bookkeeping (e.g. reset a pagination cursor, clear a draft)
   * without that logic living in the shared primitive. Not called for an aborted/superseded run.
   * A fetcher that rejects with an `AbortError` of its own (a client-side timeout) while this
   * run's signal is live has failed like any other.
   */
  onError?: (error: unknown) => void;
}

/** Options for {@link createAsyncResource}. */
export interface AsyncResourceOptions {
  /**
   * Fired synchronously on every state transition: once at run start (loading → true) and once at
   * run settle (loading → false, with `data`/`error` already committed). This is the bridge to an
   * imperative, non-signal renderer such as a `MountHost.requestUpdate()` or a
   * `FormAssociatedElement` re-render. Reactive consumers can ignore it and read {@link
   * AsyncResource.status} or `data`/`loading`/`error` inside an `effect()` instead.
   */
  onChange?: () => void;
}

/** A one-off async request with one-in-flight cancellation. `status` says everything in one value;
 * `data`, `loading` and `error` are parts of it, so no reader sees them disagree. */
export interface AsyncResource<T> {
  /** The most recent successful result, or `undefined` before the first success. */
  readonly data: ReadonlySignal<T | undefined>;
  /** Abort the in-flight run (no state mutation); call from teardown/disconnect. `loading` stays true
   * and `status` stays `loading` or `refreshing` if a run was in flight, until a later `run()` settles. */
  dispose(): void;
  /** The last failure of a run that was not aborted, cleared at the start of each `run()`. */
  readonly error: ReadonlySignal<unknown>;
  /** True from a `run()` starting until it settles (unless superseded by a newer `run()`). */
  readonly loading: ReadonlySignal<boolean>;
  /**
   * Abort any in-flight run, then start a fresh one: `fetcher` receives a new {@link AbortSignal}.
   * Sets `loading` true immediately, commits `data` on success, sets `error` (and calls
   * `options.onError`) on a failure. A run superseded by a newer `run()` or by
   * {@link AsyncResource.dispose} commits nothing and does not clear `loading`, because the newer
   * run owns it. Never rejects: a fetch failure lands on the `error` signal / `onError`, so callers
   * can `await` it without a `try`. What an effect on these signals, `onChange` or `onError` throws
   * does not stop the run either; the global error handler gets it.
   */
  run(fetcher: (signal: AbortSignal) => Promise<T>, options?: AsyncRun): Promise<void>;
  /**
   * What the resource is doing and what it has, as one {@link AsyncState} for a `switch` on `kind`:
   *
   * - `idle`: `run()` was never called.
   * - `loading`: a run is in flight and none has succeeded yet, also after a failed first run.
   * - `refreshing`: a run is in flight, and `data` is the last successful result.
   * - `success`: the last run succeeded with `data`.
   * - `error`: the last run failed with `error`, and none has succeeded yet.
   * - `stale`: the last run failed with `error`, and `data` is the last successful result.
   *
   * A run that succeeded with `undefined` counts as a success, so `refreshing` or `stale` follows it. A
   * run that supersedes one in flight changes nothing until it settles.
   */
  readonly status: ReadonlySignal<AsyncState<T, unknown>>;
}

/** Run one step that calls the caller's code: a write its effects read, `onChange` or `onError`.
 * What that throws is not the request's and does not stop the run, so the global error handler gets
 * it. */
function publish(step: () => void): void {
  try {
    untrack(step);
  } catch (error) {
    queueMicrotask(() => {
      throw error;
    });
  }
}

/** The state while a run is in flight. The same object when one already was, so that a superseding
 * run notifies nobody. */
function started<T>(state: AsyncState<T, unknown>): AsyncState<T, unknown> {
  if (state.kind === 'loading' || state.kind === 'refreshing') return state;
  return 'data' in state ? { data: state.data, kind: 'refreshing' } : { kind: 'loading' };
}

/** The state after a run failed with `error`. */
function failed<T>(state: AsyncState<T, unknown>, error: unknown): AsyncState<T, unknown> {
  return 'data' in state ? { data: state.data, error, kind: 'stale' } : { error, kind: 'error' };
}

/**
 * Create an {@link AsyncResource}: a `status` signal, its parts as `{data, loading, error}` signals and
 * one-in-flight cancellation, for a one-off REST/fetch-style call inside a view. See the module header
 * for when to use this versus a kernel-backed projection.
 */
export function createAsyncResource<T>(options?: AsyncResourceOptions): AsyncResource<T> {
  const status = signal<AsyncState<T, unknown>>({ kind: 'idle' });
  const data = signal<T | undefined>(undefined);
  const loading = signal(false);
  const error = signal<unknown>(undefined);
  // The only place that writes the four signals. No code of a caller runs between the writes, so no
  // reader can see them disagree, and a reader of several runs once for each transition.
  const commit = (next: AsyncState<T, unknown>): void =>
    batch(() => {
      const parts: { data?: T; error?: unknown; kind: string } = next;
      status.set(next);
      data.set(parts.data);
      loading.set(next.kind === 'loading' || next.kind === 'refreshing');
      error.set(parts.error);
    });
  const inFlight = createAbortHandle();
  const onChange = options?.onChange;

  async function run(
    fetcher: (signal: AbortSignal) => Promise<T>,
    runOptions?: AsyncRun
  ): Promise<void> {
    // Aborts any prior in-flight run and hands this one a fresh token (abort-on-rebuild).
    const token = inFlight.renew();
    // `run()` can be invoked synchronously from inside an unrelated ambient effect (e.g. a
    // `subscribeSignal`-driven controller mounting a view whose own MountHost render, not itself
    // signal-tracked, reads this resource's `loading`/`data`/`error` while that outer effect is
    // still executing). Without `untrack()`, that incidental read subscribes the outer effect to
    // this resource's signals, and this resource's own writes moments later (still inside the same
    // synchronous call) look like "an effect wrote to a signal it reads" to the reactive system's
    // re-entrancy guard. That is a false positive: this resource's bookkeeping has no reactive
    // relationship to whatever ambient effect is running when `run()` is called. `untrack()` keeps
    // this resource's signal writes (and any render they trigger via `onChange`) out of an
    // unrelated caller's tracked scope.
    publish(() => commit(started(status.peek())));
    if (onChange) publish(onChange);
    let settled: AsyncState<T, unknown>;
    try {
      settled = { data: await fetcher(token), kind: 'success' };
    } catch (caught) {
      settled = failed(status.peek(), caught);
    }
    // Superseded mid-flight (a newer run() or dispose() aborted this token): the newer run or the
    // teardown owns the state now, so this result or failure is dropped.
    if (token.aborted) return;
    publish(() => commit(settled));
    if ('error' in settled) {
      const { error: caught } = settled;
      publish(() => runOptions?.onError?.(caught));
    }
    if (onChange) publish(onChange);
  }

  return {
    data: readonly(data),
    loading: readonly(loading),
    error: readonly(error),
    status: readonly(status),
    run,
    dispose: () => inFlight.dispose(),
  };
}
