import { describe, expect, it, vi } from 'vitest';
import { createAsyncResource } from './async-resource.js';
import { effect, signal, untrack } from './signals.js';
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

function abortError(): Error {
  return Object.assign(new Error('aborted'), { name: 'AbortError' });
}

describe('createAsyncResource', () => {
  it('starts idle: loading false, data/error undefined', () => {
    const resource = createAsyncResource<number>();
    expect(resource.loading()).toBe(false);
    expect(resource.data()).toBeUndefined();
    expect(resource.error()).toBeUndefined();
  });

  it('run() sets loading true synchronously, then data on success and loading false', async () => {
    const resource = createAsyncResource<string>();
    const d = deferred<string>();

    const running = resource.run(() => d.promise);
    expect(resource.loading()).toBe(true);
    expect(resource.data()).toBeUndefined();

    d.resolve('ok');
    await running;

    expect(resource.loading()).toBe(false);
    expect(resource.data()).toBe('ok');
    expect(resource.error()).toBeUndefined();
  });

  it('run() passes each invocation a fresh, non-aborted AbortSignal', async () => {
    const resource = createAsyncResource<string>();
    let captured: AbortSignal | undefined;
    await resource.run((signalToken) => {
      captured = signalToken;
      return Promise.resolve('x');
    });
    expect(captured).toBeInstanceOf(AbortSignal);
    expect(captured!.aborted).toBe(false);
  });

  it('run() records a genuine failure on the error signal and clears loading', async () => {
    const resource = createAsyncResource<string>();
    const boom = new Error('network down');
    await resource.run(() => Promise.reject(boom));
    expect(resource.loading()).toBe(false);
    expect(resource.error()).toBe(boom);
    expect(resource.data()).toBeUndefined();
  });

  it('run() invokes the per-run onError for a genuine failure, after error is set', async () => {
    const resource = createAsyncResource<string>();
    const boom = new Error('nope');
    const onError = vi.fn(() => {
      expect(resource.error()).toBe(boom);
    });
    await resource.run(() => Promise.reject(boom), { onError });
    expect(onError).toHaveBeenCalledTimes(1);
    expect(onError).toHaveBeenCalledWith(boom);
  });

  it('clears a prior error at the start of the next successful run', async () => {
    const resource = createAsyncResource<string>();
    await resource.run(() => Promise.reject(new Error('first')));
    expect(resource.error()).toBeInstanceOf(Error);
    await resource.run(() => Promise.resolve('recovered'));
    expect(resource.error()).toBeUndefined();
    expect(resource.data()).toBe('recovered');
  });

  it('an AbortError the resource did not cause is a failure: error set, onError called (#745)', async () => {
    const resource = createAsyncResource<string>();
    const onError = vi.fn();
    const timedOut = abortError();
    await resource.run(() => Promise.resolve('seed'));
    await resource.run(() => Promise.reject(timedOut), { onError });
    expect(resource.loading()).toBe(false);
    expect(resource.data()).toBe('seed');
    expect(resource.error()).toBe(timedOut);
    expect(onError).toHaveBeenCalledExactlyOnceWith(timedOut);
  });

  it.each(['superseded', 'disposed'])('a %s run that rejects commits nothing', async (how) => {
    const resource = createAsyncResource<string>();
    const onError = vi.fn();
    const first = deferred<string>();
    const running = resource.run(() => first.promise, { onError });
    const next = how === 'disposed' ? resource.dispose() : resource.run(async () => 'second');
    first.reject(abortError());
    await Promise.all([running, next]);
    expect(resource.error()).toBeUndefined();
    expect(onError).not.toHaveBeenCalled();
  });

  it('run() aborts the previously in-flight run (cancel-on-rebuild)', async () => {
    const resource = createAsyncResource<string>();
    const first = deferred<string>();
    let firstSignal: AbortSignal | undefined;

    const running1 = resource.run((signalToken) => {
      firstSignal = signalToken;
      return first.promise;
    });
    expect(firstSignal!.aborted).toBe(false);

    // Supersede before the first resolves.
    const running2 = resource.run(() => Promise.resolve('second'));
    expect(firstSignal!.aborted).toBe(true);

    // Even if the superseded run resolves late, it must not clobber the newer state.
    first.resolve('first-late');
    await Promise.all([running1, running2]);

    expect(resource.data()).toBe('second');
    expect(resource.loading()).toBe(false);
  });

  it('a superseded run does not clear loading (the newer run owns it)', async () => {
    const resource = createAsyncResource<string>();
    const first = deferred<string>();
    const second = deferred<string>();

    const running1 = resource.run(() => first.promise);
    const running2 = resource.run(() => second.promise);

    // Resolve the superseded (aborted) run first; loading must stay true for the live run.
    first.resolve('stale');
    await running1;
    expect(resource.loading()).toBe(true);

    second.resolve('live');
    await running2;
    expect(resource.loading()).toBe(false);
    expect(resource.data()).toBe('live');
  });

  it('dispose() aborts the in-flight run and leaves loading as the run left it', async () => {
    const resource = createAsyncResource<string>();
    const d = deferred<string>();
    let captured: AbortSignal | undefined;

    const running = resource.run((signalToken) => {
      captured = signalToken;
      return d.promise;
    });
    expect(captured!.aborted).toBe(false);

    resource.dispose();
    expect(captured!.aborted).toBe(true);

    // A late resolve of the disposed run must not commit data.
    d.resolve('too-late');
    await running;
    expect(resource.data()).toBeUndefined();
  });

  it('onChange fires on run start (loading true) and on settle (loading false)', async () => {
    const states: boolean[] = [];
    const resource = createAsyncResource<string>({
      onChange: () => states.push(resource.loading()),
    });
    await resource.run(() => Promise.resolve('done'));
    expect(states).toEqual([true, false]);
  });

  it('a reader of data+loading runs once per transition and never sees new data while loading', async () => {
    const res = createAsyncResource<string>();
    const snapshots: string[] = [];
    effect(() => {
      snapshots.push(`${res.loading() ? 'loading' : 'idle'}:${res.data() ?? '-'}`);
    });
    await res.run(async () => 'v1');
    // initial, run-start, settle
    expect(snapshots).toEqual(['idle:-', 'loading:-', 'idle:v1']);
  });

  it('a failed run settles error and loading in one transition', async () => {
    const res = createAsyncResource<string>();
    const snapshots: string[] = [];
    effect(() => {
      const state = res.loading() ? 'loading' : 'idle';
      snapshots.push(`${state}:${res.error() === undefined ? '-' : 'err'}`);
    });
    await res.run(() => Promise.reject(new Error('nope')));
    expect(snapshots).toEqual(['idle:-', 'loading:-', 'idle:err']);
  });

  it('a rerun after a failure clears error and sets loading in one transition', async () => {
    const res = createAsyncResource<string>();
    await res.run(() => Promise.reject(new Error('nope')));
    const snapshots: string[] = [];
    effect(() => {
      const state = res.loading() ? 'loading' : 'idle';
      snapshots.push(`${state}:${res.error() === undefined ? '-' : 'err'}`);
    });
    await res.run(async () => 'ok');
    expect(snapshots).toEqual(['idle:err', 'loading:-', 'idle:-']);
  });

  it('onChange still fires exactly twice per lifecycle, success or failure', async () => {
    const onChange = vi.fn();
    const res = createAsyncResource<string>({ onChange });
    await res.run(async () => 'v1');
    expect(onChange).toHaveBeenCalledTimes(2);
    await res.run(() => Promise.reject(new Error('nope')));
    expect(onChange).toHaveBeenCalledTimes(4);
  });

  it('exposes data/loading/error as read-only signals (no .set)', () => {
    const resource = createAsyncResource<number>();
    expect((resource.data as { set?: unknown }).set).toBeUndefined();
    expect((resource.loading as { set?: unknown }).set).toBeUndefined();
    expect((resource.error as { set?: unknown }).set).toBeUndefined();
  });

  it('composes with an effect that reads a dependency to auto-refetch and cancel the prior run on dependency change', async () => {
    const resource = createAsyncResource<string>();
    const query = signal('a');
    const seen: Array<{ input: string; signalToken: AbortSignal }> = [];

    const dispose = effect(() => {
      const input = query();
      untrack(() => {
        void resource.run((signalToken) => {
          seen.push({ input, signalToken });
          return Promise.resolve(`result:${input}`);
        });
      });
    });

    // Initial run fired for the current value.
    await vi.waitFor(() => expect(resource.data()).toBe('result:a'), {
      timeout: scaledTimeout(1000),
    });

    // Changing the dependency re-runs and aborts the prior signal.
    query.set('b');
    const firstSignal = seen[0]!.signalToken;
    expect(firstSignal.aborted).toBe(true);
    await vi.waitFor(() => expect(resource.data()).toBe('result:b'), {
      timeout: scaledTimeout(1000),
    });

    expect(seen.map((entry) => entry.input)).toEqual(['a', 'b']);
    dispose();
  });

  // A caller that is not itself signal-tracked (e.g. a MountHost render) can read
  // `resource.loading()` while an unrelated ambient effect is executing, which attributes the read
  // to that effect. If `run()` then wrote `loading` in the same synchronous call, the reactive
  // system's "effect wrote to a signal it reads" re-entrancy guard would throw `ReactiveCycleError`
  // as a false positive: the resource's internal bookkeeping has no reactive relationship to
  // whichever caller invokes `run()`.
  it('run() does not throw when invoked synchronously from inside an effect that already read one of its signals', async () => {
    // A synchronous throw inside an async function's pre-first-await body becomes a rejected
    // promise, not a thrown exception at the call site, so a `try/catch` around the call would not
    // observe it. Capture the returned promise and assert on its settlement instead.
    const resource = createAsyncResource<string>();
    let runPromise: Promise<void> | undefined;
    const dispose = effect(() => {
      resource.loading(); // incidental read, as a MountHost render triggered inside this effect would do
      runPromise = resource.run(() => Promise.resolve('x'));
    });
    await expect(runPromise).resolves.toBeUndefined();
    dispose();
  });
});

describe('createAsyncResource with an observer that throws (#744)', () => {
  /** What reaches the global error handler while `act` and the microtasks after it run. */
  async function reported(act: () => Promise<void>): Promise<unknown[]> {
    const errors: unknown[] = [];
    const onUncaught = (event: ErrorEvent): void => {
      event.preventDefault();
      event.stopImmediatePropagation();
      errors.push((event.error as Error).message);
    };
    window.addEventListener('error', onUncaught, true);
    try {
      await act();
      await new Promise((resolve) => setTimeout(resolve));
    } finally {
      window.removeEventListener('error', onUncaught, true);
    }
    return errors;
  }

  it('still fetches when an effect throws as loading starts, and reports that error', async () => {
    const resource = createAsyncResource<number>();
    const states: boolean[] = [];
    const dispose = effect(() => {
      states.push(resource.loading());
      if (resource.loading()) throw new Error('reader boom');
    });
    const fetcher = vi.fn(async () => 1);
    const errors = await reported(() => resource.run(fetcher));
    dispose();
    expect(fetcher).toHaveBeenCalledTimes(1);
    expect(states).toEqual([false, true, false]);
    expect(resource.data()).toBe(1);
    expect(errors).toEqual(['reader boom']);
  });

  it('never rejects when onChange or onError throws, and runs every step', async () => {
    let changes = 0;
    const resource = createAsyncResource<number>({
      onChange: () => {
        throw new Error(`onChange ${++changes}`);
      },
    });
    const fetcher = vi.fn(() => Promise.reject(new Error('fetch')));
    const onError = (): never => {
      throw new Error('onError');
    };
    const errors = await reported(() => resource.run(fetcher, { onError }));
    expect(fetcher).toHaveBeenCalledTimes(1);
    expect(resource.loading()).toBe(false);
    expect(errors).toEqual(['onChange 1', 'onError', 'onChange 2']);
  });
});
