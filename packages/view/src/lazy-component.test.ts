// Coverage for `createLazyComponent`, the runtime helper for lazily importing, registering,
// prefetching, and rendering a component. See packages/view/DESIGN.md, `lazy-component.ts`, for the design
// decision the AC1 tests cite, and the dedup-vs-cancel-and-restart reasoning behind the shape under
// test.
import { afterEach, describe, expect, it, vi } from 'vitest';
import { html } from 'lit-html';
import { createLazyComponent } from './lazy-component.js';
import { effect } from './signals.js';
import { defineElement } from './define-element.js';
import { defineView } from './define-view.js';
import {
  applyDefineViewHotUpdate,
  installDefineViewHotReload,
  uninstallDefineViewHotReload,
} from './define-view-hmr.js';
import { scaledTimeout } from './timeout-scale.test.support.js';

function deferred<T>(): {
  promise: Promise<T>;
  reject: (error: unknown) => void;
  resolve: (value: T) => void;
} {
  let resolve!: (value: T) => void;
  let reject!: (error: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

let tagSeq = 0;
const freshTag = (): `${string}-${string}` => `sb-lazy-component-test-${tagSeq++}`;

describe('createLazyComponent', () => {
  it('starts idle: loading false, data/error undefined', () => {
    const lazy = createLazyComponent<string>(() => Promise.resolve('x'));
    expect(lazy.loading()).toBe(false);
    expect(lazy.data()).toBeUndefined();
    expect(lazy.error()).toBeUndefined();
  });

  it('load() sets loading true synchronously, then commits data on success (pending/success states, AC3)', async () => {
    const lazy = createLazyComponent<string>(() => Promise.resolve('widget'));
    const running = lazy.load();
    expect(lazy.loading()).toBe(true);
    expect(lazy.data()).toBeUndefined();

    await expect(running).resolves.toBe('widget');
    expect(lazy.loading()).toBe(false);
    expect(lazy.data()).toBe('widget');
    expect(lazy.error()).toBeUndefined();
  });

  // #94: `data` and `loading` (and `error` and `loading`) are written as pairs. A reader of both
  // must run once per transition and never see the new value while `loading` is still stale.
  it('a reader of data and loading runs once when a load commits, never with new data and loading still true (#94)', async () => {
    const lazy = createLazyComponent<string>(() => Promise.resolve('widget'));
    const seen: Array<[string | undefined, boolean]> = [];
    const dispose = effect(() => {
      seen.push([lazy.data(), lazy.loading()]);
    });
    await lazy.load();
    dispose();
    expect(seen).toEqual([
      [undefined, false],
      [undefined, true],
      ['widget', false],
    ]);
  });

  it('a reader of error and loading runs once when a load fails, never with the error set and loading still true (#94)', async () => {
    const lazy = createLazyComponent<string>(() => Promise.reject(new Error('boom')));
    const seen: Array<[boolean, boolean]> = [];
    const dispose = effect(() => {
      seen.push([lazy.error() !== undefined, lazy.loading()]);
    });
    await expect(lazy.load()).rejects.toThrow('boom');
    dispose();
    expect(seen).toEqual([
      [false, false],
      [false, true],
      [true, false],
    ]);
  });

  it('load() passes the loader a fresh, non-aborted AbortSignal', async () => {
    const lazy = createLazyComponent<string>((signal) => {
      expect(signal).toBeInstanceOf(AbortSignal);
      expect(signal.aborted).toBe(false);
      return Promise.resolve('x');
    });
    await lazy.load();
  });

  // AC3: a genuine import failure is observable via `error`, and rejects load() — not an uncaught
  // exception.
  it('load() records a genuine import failure on the error signal, clears loading, and rejects (AC3)', async () => {
    const boom = new Error('chunk 404');
    const lazy = createLazyComponent<string>(() => Promise.reject(boom));
    await expect(lazy.load()).rejects.toBe(boom);
    expect(lazy.loading()).toBe(false);
    expect(lazy.error()).toBe(boom);
    expect(lazy.data()).toBeUndefined();
  });

  it('invokes onError for a genuine failure, after the error signal is set', async () => {
    const boom = new Error('nope');
    let errorSignalAtCallTime: unknown;
    const onError = vi.fn((error: unknown) => {
      errorSignalAtCallTime = lazy.error();
      expect(error).toBe(boom);
    });
    const lazy = createLazyComponent<string>(() => Promise.reject(boom), { onError });

    await expect(lazy.load()).rejects.toBe(boom);
    expect(onError).toHaveBeenCalledTimes(1);
    expect(onError).toHaveBeenCalledWith(boom);
    expect(errorSignalAtCallTime).toBe(boom);
  });

  // --- AC2: dedup under concurrency (exactly-once registration) --------------------------------

  // concurrent load() calls during an in-flight attempt still share one promise.
  it('dedupes concurrent load() calls: the loader runs exactly once and every caller gets the same result (AC2)', async () => {
    let callCount = 0;
    const d = deferred<string>();
    const lazy = createLazyComponent<string>(() => {
      callCount++;
      return d.promise;
    });

    const p1 = lazy.load();
    const p2 = lazy.load();
    const p3 = lazy.load();
    expect(callCount).toBe(1);

    d.resolve('widget');
    await expect(Promise.all([p1, p2, p3])).resolves.toEqual(['widget', 'widget', 'widget']);
    expect(lazy.data()).toBe('widget');
  });

  it('a successful load() caches the result: a later load() does not re-invoke the loader (steady state)', async () => {
    let callCount = 0;
    const lazy = createLazyComponent<string>(async () => {
      callCount++;
      return 'widget';
    });
    await expect(lazy.load()).resolves.toBe('widget');
    expect(callCount).toBe(1);
    await expect(lazy.load()).resolves.toBe('widget');
    expect(callCount).toBe(1);
  });

  // AC7 "duplicate registration": concurrency does not just dedupe the loader call count in the
  // abstract — it prevents a real `defineElement` collision that would otherwise fire on a second,
  // redundant registration attempt.
  it('duplicate registration: concurrent load() calls register the underlying element exactly once (AC2/AC7)', async () => {
    const tagName = freshTag();
    let registerCount = 0;
    class Widget extends HTMLElement {}
    const lazy = createLazyComponent<CustomElementConstructor>(async () => {
      registerCount++;
      defineElement(tagName, Widget);
      return Widget;
    });

    const [a, b, c] = await Promise.all([lazy.load(), lazy.load(), lazy.load()]);
    expect(registerCount).toBe(1);
    expect(a).toBe(Widget);
    expect(b).toBe(Widget);
    expect(c).toBe(Widget);
    expect(customElements.get(tagName)).toBe(Widget);
  });

  // AC3: a real defineElement collision (different ctor, same tag) thrown synchronously inside
  // `loader` becomes a rejected promise on the same path as an ordinary import failure, with no
  // special-case code in this primitive.
  it('propagates a real defineElement registration collision through the error signal, not an uncaught exception (AC3)', async () => {
    const tagName = freshTag();
    class FirstCtor extends HTMLElement {}
    class SecondCtor extends HTMLElement {}
    defineElement(tagName, FirstCtor); // pre-register a different constructor under the same tag

    const lazy = createLazyComponent<CustomElementConstructor>(async () => {
      defineElement(tagName, SecondCtor); // real collision: dev/test default throws synchronously
      return SecondCtor;
    });

    await expect(lazy.load()).rejects.toThrow(/already registered with a different constructor/);
    expect(lazy.error()).toBeInstanceOf(Error);
    expect(lazy.loading()).toBe(false);
    expect(customElements.get(tagName)).toBe(FirstCtor); // collision default: first ctor still wins
  });

  // --- AC7: retry after failure -------------------------------------------------------------------

  it('a load() after a failed attempt starts a fresh attempt (retry), clearing the prior error (AC7)', async () => {
    let callCount = 0;
    const lazy = createLazyComponent<string>(async () => {
      callCount++;
      if (callCount === 1) throw new Error('first attempt fails');
      return 'widget';
    });

    await expect(lazy.load()).rejects.toThrow('first attempt fails');
    expect(lazy.error()).toBeInstanceOf(Error);

    await expect(lazy.load()).resolves.toBe('widget');
    expect(callCount).toBe(2);
    expect(lazy.error()).toBeUndefined();
    expect(lazy.data()).toBe('widget');
  });

  // A loader that throws before returning its promise settles the attempt during load()'s own
  // synchronous call. That already-rejected promise must not be kept as the pending attempt: a later
  // load()/preload() runs the loader again.
  it('retries after a loader that threw synchronously', async () => {
    let attempts = 0;
    const lazy = createLazyComponent<string>(() => {
      attempts += 1;
      if (attempts === 1) throw new Error('chunk manifest not ready');
      return Promise.resolve('component');
    });
    await expect(lazy.load()).rejects.toThrow('chunk manifest not ready');
    expect(lazy.loading()).toBe(false);
    expect(lazy.error()).toBeInstanceOf(Error);
    await expect(lazy.load()).resolves.toBe('component');
    expect(attempts).toBe(2); // the loader ran twice
  });

  it('preload() after a synchronously-throwing loader retries too', async () => {
    let attempts = 0;
    const lazy = createLazyComponent<string>(() => {
      attempts += 1;
      if (attempts === 1) throw new Error('not yet');
      return Promise.resolve('component');
    });
    lazy.preload();
    lazy.preload();
    expect(attempts).toBe(2); //
    await expect(lazy.load()).resolves.toBe('component');
    expect(attempts).toBe(2);
  });

  // --- AC7: aborted consumers ----------------------------------------------------------------------

  it('dispose() aborts the in-flight signal without mutating loading/data/error (mirrors AsyncResource.dispose)', async () => {
    const d = deferred<string>();
    let captured: AbortSignal | undefined;
    const lazy = createLazyComponent<string>((signal) => {
      captured = signal;
      return d.promise;
    });

    const running = lazy.load();
    expect(lazy.loading()).toBe(true);
    lazy.dispose();
    expect(captured!.aborted).toBe(true);
    // No state mutation from dispose() itself — mirrors createAsyncResource's dispose() contract.
    expect(lazy.loading()).toBe(true);
    expect(lazy.data()).toBeUndefined();
    expect(lazy.error()).toBeUndefined();

    // A bare loader (like a real dynamic import()) can't actually be force-cancelled — it resolves
    // late anyway. The result must be discarded (never committed as data), and the original promise
    // handed to the caller settles (rejects) rather than hanging forever.
    d.resolve('too-late');
    await expect(running).rejects.toThrow();
    expect(lazy.data()).toBeUndefined();
    expect(lazy.error()).toBeUndefined(); // an abort is not a genuine failure
  });

  it("a loader's own AbortError with an unaborted token sets error and clears loading", async () => {
    const own = new DOMException('loader timeout', 'AbortError');
    const onError = vi.fn();
    const lazy = createLazyComponent<string>(() => Promise.reject(own), { onError });
    await expect(lazy.load()).rejects.toBe(own);
    expect(lazy.error()).toBe(own);
    expect(lazy.loading()).toBe(false);
    expect(onError).toHaveBeenCalledWith(own);
  });

  it('a load() call after an aborted attempt settles starts a genuinely fresh attempt (retry after abort, AC7)', async () => {
    let callCount = 0;
    const first = deferred<string>();
    const capturedSignals: AbortSignal[] = [];
    const lazy = createLazyComponent<string>((signal) => {
      callCount++;
      capturedSignals.push(signal);
      return callCount === 1 ? first.promise : Promise.resolve('retry-result');
    });

    const firstLoad = lazy.load();
    expect(capturedSignals[0]!.aborted).toBe(false);
    lazy.dispose();
    expect(capturedSignals[0]!.aborted).toBe(true);

    first.resolve('too-late');
    await expect(firstLoad).rejects.toThrow();

    await expect(lazy.load()).resolves.toBe('retry-result');
    expect(callCount).toBe(2);
    expect(capturedSignals[1]!.aborted).toBe(false);
    expect(lazy.data()).toBe('retry-result');
  });

  // dispose() then an immediate load() is not affected by the `starting` gate state.
  it('dispose() then an immediate load() (before the disposed attempt settles) returns the SAME stale, about-to-reject attempt — the dedup gate reopens only once that attempt finishes settling, not synchronously with dispose() (see the module header)', async () => {
    let callCount = 0;
    const first = deferred<string>();
    const lazy = createLazyComponent<string>(() => {
      callCount++;
      return first.promise;
    });

    const firstLoad = lazy.load();
    lazy.dispose();
    // Called synchronously, in the same tick as dispose() — before the disposed attempt's own catch
    // block has had a chance to run and reopen the dedup gate.
    const immediateReload = lazy.load();

    expect(immediateReload).toBe(firstLoad); // same promise — no new attempt started yet
    expect(callCount).toBe(1);

    first.resolve('too-late'); // the disposed loader eventually settles on its own
    await expect(firstLoad).rejects.toThrow();
    await expect(immediateReload).rejects.toThrow(); // the very same rejection, since it's the same promise

    // Here the gate has reopened (the disposed attempt's own settlement ran), so a call after this
    // point starts fresh.
    await expect(lazy.load()).resolves.toBe('too-late');
    expect(callCount).toBe(2);
  });

  it('dispose() does not clear a previously cached success', async () => {
    const lazy = createLazyComponent<string>(() => Promise.resolve('widget'));
    await expect(lazy.load()).resolves.toBe('widget');
    lazy.dispose(); // nothing in flight — a no-op
    expect(lazy.data()).toBe('widget');
    await expect(lazy.load()).resolves.toBe('widget'); // still cached, no re-import
  });

  it('dispose() with nothing in flight and nothing ever loaded is a safe no-op', () => {
    const lazy = createLazyComponent<string>(() => Promise.resolve('x'));
    expect(() => lazy.dispose()).not.toThrow();
    expect(lazy.loading()).toBe(false);
  });

  // --- AC4: preload() never produces an unhandled rejection -----------------------------------------

  it('preload() triggers the loader (pending observable) without requiring the caller to await it (AC4)', () => {
    let callCount = 0;
    const lazy = createLazyComponent<string>(() => {
      callCount++;
      return Promise.resolve('widget');
    });
    lazy.preload();
    expect(callCount).toBe(1);
    expect(lazy.loading()).toBe(true);
  });

  it('a duplicate preload() while already pending does not start a second attempt (AC2 x AC4)', async () => {
    let callCount = 0;
    const d = deferred<string>();
    const lazy = createLazyComponent<string>(() => {
      callCount++;
      return d.promise;
    });
    lazy.preload();
    lazy.preload();
    expect(callCount).toBe(1);
    d.resolve('widget');
    await vi.waitFor(() => expect(lazy.data()).toBe('widget'), { timeout: scaledTimeout(1000) });
  });

  // --- Signals are read-only from the outside -------------------------------------------------------

  it('exposes data/loading/error as read-only signals (no .set)', () => {
    const lazy = createLazyComponent<string>(() => Promise.resolve('x'));
    expect((lazy.data as { set?: unknown }).set).toBeUndefined();
    expect((lazy.loading as { set?: unknown }).set).toBeUndefined();
    expect((lazy.error as { set?: unknown }).set).toBeUndefined();
  });

  // --- AC5 + AC7 "HMR development mode": composition with defineView's state-preserving HMR ---------
  //
  // Real Vite HMR (module re-execution driven by `import.meta.hot`) cannot run inside Vitest —
  // `packages/vite-hmr`'s own suite documents the identical constraint and tests its pure
  // transform instead of a live dev server. What is testable here: `define-view-hmr.ts`'s
  // own dev seam (`applyDefineViewHotUpdate`), driven directly — exactly how the Vite plugin's
  // injected `import.meta.hot.accept` handler drives it in a real dev session — against a component
  // this primitive lazily loaded and cached, proving `createLazyComponent`'s cache does not fight a
  // hot-swapped implementation. This does not re-prove `applyDefineViewHotUpdate`'s own swap/reload
  // semantics (already covered by `define-view-hmr.test.ts`); it proves the composition boundary.
  describe('composition with defineView + state-preserving HMR (AC5, AC7)', () => {
    afterEach(() => uninstallDefineViewHotReload());

    it('a cached lazy-loaded defineView component keeps its identity across a hot swap of its implementation', async () => {
      installDefineViewHotReload();
      const tagName = freshTag();
      const lazy = createLazyComponent<CustomElementConstructor>(() =>
        Promise.resolve(defineView({ tag: tagName, state: () => ({}), template: () => html`v1` }))
      );

      const ctorV1 = await lazy.load();
      expect(lazy.data()).toBe(ctorV1);

      // Simulate the dev-server re-executing the component module after a source edit — the same
      // call define-view-hmr's own Vite accept-glue drives.
      const result = applyDefineViewHotUpdate(tagName, {
        tag: tagName,
        state: () => ({}),
        template: () => html`v2`,
      });
      expect(result.kind).toBe('swapped');

      // The constructor identity `createLazyComponent` cached is unchanged — defineView's HMR swaps
      // the implementation behind that same stable class, it never returns a new one — so the cached
      // `data` is still the live, correct class. No re-load() or cache-invalidation is needed on this
      // side of the composition.
      expect(lazy.data()).toBe(ctorV1);
      await expect(lazy.load()).resolves.toBe(ctorV1); // steady-state cache hit stays correct too
    });
  });
});

describe('createLazyComponent with a subscriber that throws', () => {
  /** Collects what reaches `window` as an uncaught error while `act` and the task after it run. */
  const uncaughtDuring = async (act: () => Promise<void>): Promise<unknown[]> => {
    const uncaught: unknown[] = [];
    const onUncaught = (event: ErrorEvent): void => {
      event.preventDefault();
      event.stopImmediatePropagation(); // so Vitest does not count it as an unhandled error
      uncaught.push(event.error);
    };
    window.addEventListener('error', onUncaught, true);
    try {
      await act();
      await new Promise((resolve) => setTimeout(resolve, 0));
    } finally {
      window.removeEventListener('error', onUncaught, true);
    }
    return uncaught;
  };
  const viewError = new Error('template');

  it('a load that succeeded stays a success, and the error is reported as uncaught', async () => {
    const loader = vi.fn(() => Promise.resolve('widget'));
    const onError = vi.fn();
    const lazy = createLazyComponent<string>(loader, { onError });
    const stop = effect(() => {
      if (lazy.data() !== undefined) throw viewError;
    });
    const uncaught = await uncaughtDuring(async () => {
      await expect(lazy.load()).resolves.toBe('widget');
      await expect(lazy.load()).resolves.toBe('widget');
    });
    expect(uncaught).toEqual([viewError]);
    expect(loader).toHaveBeenCalledTimes(1);
    expect(onError).not.toHaveBeenCalled();
    expect(lazy.error()).toBeUndefined();
    expect(lazy.loading()).toBe(false);
    stop();
  });

  it('a load that failed still rejects with the loader’s error and calls onError', async () => {
    const chunkError = new Error('chunk 404');
    const onError = vi.fn();
    const lazy = createLazyComponent<string>(() => Promise.reject(chunkError), { onError });
    const stop = effect(() => {
      if (lazy.error() !== undefined) throw viewError;
    });
    const uncaught = await uncaughtDuring(async () => {
      await expect(lazy.load()).rejects.toBe(chunkError);
    });
    expect(uncaught).toEqual([viewError]);
    expect(onError).toHaveBeenCalledExactlyOnceWith(chunkError);
    stop();
  });

  it('a subscriber that throws on the pending state does not keep the loader from running', async () => {
    const lazy = createLazyComponent<string>(() => Promise.resolve('widget'));
    const stop = effect(() => {
      if (lazy.loading()) throw viewError;
    });
    const uncaught = await uncaughtDuring(async () => {
      await expect(lazy.load()).resolves.toBe('widget');
    });
    expect(uncaught).toEqual([viewError]);
    stop();
  });
});
