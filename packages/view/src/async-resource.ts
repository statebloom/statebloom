// `createAsyncResource()`: an async-resource primitive for the REST/`apiFetch` path, built on
// `createAbortHandle` (./abort-handle). The abort handle covers cancellation; this adds the state
// around it that each abortable fetch otherwise writes by hand: a `loading` flag, an `error` slot,
// the AbortError special case, and the `if (!signal.aborted)` finally-guard (callers include
// `mountAuditLogView` and `TemplateFormElement`).
//
// Why this is not `createResource`, and when not to use it
// A general `createResource()` is rejected at the
// `signals.ts` core layer: `@statebloom/local-first`'s projection/sync layer (streamed projections,
// optimistic overlays) is the async-data answer for synced entities, and a second competing async
// primitive there would blur the "server state comes from sync or API abstractions" boundary
// (a design boundary of the application layer). This primitive covers the one narrow case that rejection leaves open: a one-off,
// non-kernel async call inside a view that wants `{data, loading, error}` without three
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
// change is not a dedicated method: compose the existing `effect`/`on` primitives, e.g.
// `effect(on(dep, () => void resource.run((s) => apiFetch(url(dep()), { signal: s }))))`. Each
// `run()` cancels the prior in-flight request (via `createAbortHandle().renew()`), so that
// composition gives "re-fetch and cancel the previous request when a dependency changes" with no
// extra machinery. Call sites whose trigger already owns an effect/subscription (a workspace-store
// bridge) or a non-signal lifecycle (`FormAssociatedElement.configurationChanged`) call `run()`
// imperatively instead.

import { createAbortHandle } from './abort-handle.js';
import { batch, readonly, signal, untrack, type ReadonlySignal } from './signals.js';

/** Per-`run()` options. */
export interface AsyncRun {
  /**
   * Handler for a genuine (non-abort) failure of this run: invoked in the catch after the `error`
   * signal is set and before the run settles, scoped to this run's abort token. This is where a
   * call site does its failure-path bookkeeping (e.g. reset a pagination cursor, clear a draft)
   * without that logic living in the shared primitive. Not called for an aborted/superseded run.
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
   * AsyncResource.data}/`loading`/`error` inside an `effect()` instead.
   */
  onChange?: () => void;
}

/** A one-off async request with `{data, loading, error}` signals and one-in-flight cancellation. */
export interface AsyncResource<T> {
  /** The most recent successful result, or `undefined` before the first success. */
  readonly data: ReadonlySignal<T | undefined>;
  /** Abort the in-flight run (no state mutation); call from teardown/disconnect. */
  dispose(): void;
  /** The last genuine (non-abort) failure, cleared at the start of each `run()`. */
  readonly error: ReadonlySignal<unknown>;
  /** True from a `run()` starting until it settles (unless superseded by a newer `run()`). */
  readonly loading: ReadonlySignal<boolean>;
  /**
   * Abort any in-flight run, then start a fresh one: `fetcher` receives a new {@link AbortSignal}.
   * Sets `loading` true immediately, commits `data` on success, sets `error` (and calls
   * `options.onError`) on a genuine failure. A run superseded by a newer `run()` or by
   * {@link AsyncResource.dispose} commits nothing and does not clear `loading`, because the newer
   * run owns it. Never rejects: a fetch failure lands on the `error` signal / `onError`, so callers
   * can `await` it without a `try`. What an effect on these signals, `onChange` or `onError` throws
   * does not stop the run either; the global error handler gets it.
   */
  run(fetcher: (signal: AbortSignal) => Promise<T>, options?: AsyncRun): Promise<void>;
}

function isAbortError(error: unknown): boolean {
  // A duck-typed name check (`error.name === 'AbortError'`) rather than `instanceof DOMException`,
  // so it holds across fetch/AbortController implementations.
  return error instanceof Error && error.name === 'AbortError';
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

/**
 * Create an {@link AsyncResource}: `{data, loading, error}` signals plus one-in-flight cancellation,
 * for a one-off REST/fetch-style call inside a view. See the module header for when to use this
 * versus a kernel-backed projection.
 */
export function createAsyncResource<T>(options?: AsyncResourceOptions): AsyncResource<T> {
  const data = signal<T | undefined>(undefined);
  const loading = signal(false);
  const error = signal<unknown>(undefined);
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
    // unrelated caller's tracked scope. Each transition is one `batch()`: a reader of `data` +
    // `loading` must never observe the new `data` while `loading` is still true, and each
    // transition costs a reader one run rather than one per write.
    publish(() =>
      batch(() => {
        loading.set(true);
        error.set(undefined);
      })
    );
    if (onChange) publish(onChange);
    // What the settle commits alongside `loading = false`; filled in by the outcome below.
    let settle: (() => void) | undefined;
    let failure: { readonly caught: unknown } | undefined;
    try {
      const result = await fetcher(token);
      settle = () => data.set(result);
    } catch (caught) {
      if (!isAbortError(caught)) {
        settle = () => error.set(caught);
        failure = { caught };
      }
    }
    // Superseded mid-flight (a newer run() or dispose() aborted this token): the newer run or the
    // teardown owns the state now, so this result or failure is dropped.
    if (token.aborted) return;
    publish(() =>
      batch(() => {
        settle?.();
        loading.set(false);
      })
    );
    if (failure !== undefined) {
      const { caught } = failure;
      publish(() => runOptions?.onError?.(caught));
    }
    if (onChange) publish(onChange);
  }

  return {
    data: readonly(data),
    loading: readonly(loading),
    error: readonly(error),
    run,
    dispose: () => inFlight.dispose(),
  };
}
