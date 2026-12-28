// `createLazyComponent`: lazily import, register, prefetch, and render a component. It combines a
// dynamic `import()` with pending/error UI state, registration deduplication, prefetch, and
// cancellation, and composes with `createAsyncResource` and `defineView`'s HMR.
//
// `loader` does the dynamic import and calls the imported module's own `defineXyz()` factory:
//
//   const lazyWidget = createLazyComponent(async () => {
//     const { defineBigWidget } = await import('./big-widget.js');
//     return defineBigWidget(); // registers via defineElement/defineView, returns the class
//   });
//
// Rules:
//   - Deduplicated, not cancel-and-restart: overlapping `load()` calls share one attempt and one
//     result. Never route `load()` through `AsyncResource.run()`, which aborts the prior attempt.
//     The dedup gate (in-flight promise plus settled-success cache) is the one local `state`;
//     `createAbortHandle` is used only for `dispose()`.
//   - A registration collision thrown by `defineXyz()` rejects `loader()` and reaches the same
//     `error` signal as an import failure, with no special case.
//   - Only the loader decides the outcome of an attempt. Writing the signals runs their subscribers (a
//     view's render); an error one of them throws is reported as uncaught, never as a load failure.
//   - A bare `import()` cannot be aborted. `dispose()` aborts the `AbortSignal` passed to `loader`;
//     a result that resolves after disposal is discarded, and the disposed caller's promise rejects.
//   - `dispose()` does not reopen the dedup gate synchronously. `state` returns to `idle` only when
//     the disposed attempt settles, so a `load()` right after `dispose()` returns that same
//     about-to-reject promise; an eager reset would let the old attempt overwrite the new one.
//     "dispose() then an immediate load()" in `lazy-component.test.ts` pins this timing.
//
// Design decisions and rejected alternatives: packages/view/DESIGN.md, `lazy-component.ts`, and the
// README's "Lazy loading and code-splitting".
import { createAbortHandle } from './abort-handle.js';
import { batch, readonly, signal, untrack, type ReadonlySignal } from './signals.js';

/** Per-{@link createLazyComponent} options. Not parameterized by `T` — unlike
 * {@link import('./async-resource.js').AsyncResourceOptions} (which this mirrors), nothing in this
 * options shape depends on the loaded value's type. */
export interface LazyComponentOptions {
  /**
   * Handler for a genuine (non-abort) failure of the current attempt: invoked in the catch after the
   * `error` signal is set. Not called for an attempt discarded by {@link LazyComponent.dispose}.
   * Mirrors {@link import('./async-resource.js').AsyncRun.onError}'s placement/timing contract.
   */
  onError?: (error: unknown) => void;
}

/** A deduplicated lazy component load: `{data, loading, error}` signals plus `load`/`preload`/
 * `dispose`. See the module header for the exactly-once/dedup contract this implements and how it
 * differs from `createAsyncResource`'s cancel-and-restart `run()`. */
export interface LazyComponent<T> {
  /** The resolved value of the most recent successful attempt, or `undefined` before the first
   * success. Never reset by a later failed attempt; a failure only ever updates {@link error}. */
  readonly data: ReadonlySignal<T | undefined>;
  /**
   * Aborts the in-flight attempt's `AbortSignal` (if any) — call from teardown/disconnect. No state
   * mutation of its own (mirrors `AsyncResource.dispose()`); a subsequently-settling discarded attempt
   * is what resets the dedup gate so a later `load()` retries. Does not clear a previously cached
   * success. See the module header for what this can and cannot force `loader` to stop doing.
   */
  dispose(): void;
  /** The last genuine (non-abort) failure, cleared at the start of the next attempt. */
  readonly error: ReadonlySignal<unknown>;
  /**
   * Trigger the loader, deduplicated:
   *  - No attempt yet, or the last attempt failed or has finished settling after being aborted →
   *    starts a fresh attempt. A `dispose()`-aborted attempt does not reopen this immediately;
   *    see `dispose()`'s doc and the module header's "does not synchronously reopen the dedup gate"
   *    section for why a `load()` called synchronously right after `dispose()` still returns that
   *    same, about-to-reject attempt rather than starting a new one.
   *  - An attempt is currently in flight → returns the same promise every concurrent/repeat caller
   *    gets; `loader` runs exactly once for however many callers overlap it.
   *  - The last attempt succeeded → returns the cached resolved value immediately, no re-import.
   *    This is what "registers exactly once" means in steady state too, not just at the race.
   *
   * Rejects with the loader's own failure (a genuine import/registration failure) or with an abort
   * error if the in-flight attempt was discarded by {@link dispose}. Callers that want a
   * never-rejects, fire-and-forget trigger should use {@link preload} instead.
   */
  load(): Promise<T>;
  /** True from the loader starting until it settles. An attempt discarded by {@link dispose} leaves
   * `loading` exactly as `dispose()` found it — mirrors `AsyncResource.dispose()`'s "no state
   * mutation" contract — until a later `load()`/`preload()` call starts a fresh attempt. */
  readonly loading: ReadonlySignal<boolean>;
  /**
   * Fire-and-forget wrapper around {@link load} for hover/route-prefetch use: triggers the same
   * deduplicated attempt but swallows a rejection from it internally, so a caller who never awaits
   * `preload()` gets no unhandled-rejection warning. The shared `error` signal (and a later real
   * `load()` caller) still observes the failure and can retry: `preload()` hides the rejection from
   * its own caller only; the rest of this instance's state still sees it.
   */
  preload(): void;
}

function createAbortError(): Error {
  return Object.assign(
    new Error(
      'createLazyComponent: the in-flight attempt was aborted via dispose() before it settled.'
    ),
    { name: 'AbortError' }
  );
}

/** Write one transition of the signals, in one batch and outside whatever effect is running. The
 * caller of `load()` did not cause an error that a subscriber throws, so the global error handler gets
 * it. */
function publish(write: () => void): void {
  try {
    untrack(() => batch(write));
  } catch (error) {
    queueMicrotask(() => {
      throw error;
    });
  }
}

/** The dedup gate's states — a discriminated union rather than a boolean flag pair, since
 * "succeeded" needs to carry the cached value and "pending" needs to carry the shared promise.
 * `starting` covers the synchronous part of `runAttempt`: `load()` only records the attempt
 * as `pending` if it is still `starting` afterwards, i.e. it did not already settle (a loader that
 * throws before returning its promise resets the gate to `idle` during that synchronous part). */
type AttemptState<T> =
  | { readonly kind: 'idle' }
  | { readonly kind: 'starting' }
  | { readonly kind: 'pending'; readonly promise: Promise<T> }
  | { readonly kind: 'succeeded'; readonly value: T };

/**
 * Create a {@link LazyComponent}: `{data, loading, error}` signals plus a deduplicated `load()` —
 * concurrent/repeat calls while an attempt is in flight, or after it has succeeded, never re-invoke
 * `loader`. See the module header for the design and how this composes with
 * `createAsyncResource`, `defineElement`'s collision handling, and `defineView`'s state-preserving HMR.
 */
export function createLazyComponent<T>(
  loader: (signal: AbortSignal) => Promise<T>,
  options?: LazyComponentOptions
): LazyComponent<T> {
  const data = signal<T | undefined>(undefined);
  const loading = signal(false);
  const error = signal<unknown>(undefined);
  const abortHandle = createAbortHandle();
  const onError = options?.onError;

  let state: AttemptState<T> = { kind: 'idle' };

  async function runAttempt(token: AbortSignal): Promise<T> {
    let result: T;
    try {
      result = await loader(token);
      // The loader resolved successfully despite dispose() aborting mid-flight; a bare dynamic
      // import() cannot itself be cancelled, so this is expected, not a bug. Discard the result
      // instead of committing state a caller explicitly abandoned.
      if (token.aborted) throw createAbortError();
    } catch (caught) {
      state = { kind: 'idle' };
      if (token.aborted) {
        // Aborted via dispose(): matches AsyncResource's "no state mutation" contract for a
        // discarded run; `loading`/`error` are left exactly as dispose() found them.
        throw caught;
      }
      // A genuine (non-abort) failure: the import rejected, or `loader` itself threw synchronously
      // (a real defineElement/defineView registration collision) and became a rejected promise
      // here with no special-case code, since `loader` is awaited inside this same try.
      publish(() => {
        error.set(caught);
        loading.set(false);
      });
      onError?.(caught);
      throw caught;
    }
    // Before the write below: a subscriber that calls `load()` gets the cached value.
    state = { kind: 'succeeded', value: result };
    publish(() => {
      data.set(result);
      loading.set(false);
    });
    return result;
  }

  function load(): Promise<T> {
    if (state.kind === 'succeeded') return Promise.resolve(state.value);
    if (state.kind === 'pending') return state.promise;

    const token = abortHandle.renew();
    publish(() => {
      loading.set(true);
      error.set(undefined);
    });
    state = { kind: 'starting' };
    const attempt = runAttempt(token);
    // A synchronous loader throw already settled the attempt and reopened the gate (`idle`);
    // recording it as pending would hand that rejection to every later caller, never retrying.
    if (state.kind === 'starting') state = { kind: 'pending', promise: attempt };
    return attempt;
  }

  function preload(): void {
    void load().catch(() => {
      // Intentionally swallowed: a fire-and-forget prefetch must never surface as an unhandled
      // rejection. The `error` signal (set inside runAttempt before this catch runs) and any later
      // real `load()` caller still observe the failure and can retry.
    });
  }

  function dispose(): void {
    abortHandle.dispose();
  }

  return {
    data: readonly(data),
    loading: readonly(loading),
    error: readonly(error),
    load,
    preload,
    dispose,
  };
}
