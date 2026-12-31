// What a test of an application's store puts in place of the server: a submit port with a script, and a
// feed the test pushes rows into. `storeSettled` waits until every write has its answer. They name what they
// need by shape (see store-seams.ts).
import type { SubmitAnswer, SubmittedWrite, SyncedChange, SyncTarget } from './store-seams.js';

const pause = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms));

/** One answer of a {@link ScriptedSubmitPort}, `delayMs` after the write was sent. Default: at once. */
export type ScriptedAnswer<V> = SubmitAnswer<V> & { readonly delayMs?: number };

/** The part of `LocalStore` the helpers use. */
export interface LocalStoreLike<V> {
  applyServerResult(
    intentId: string, // parse-once-exempt: compared for equality only
    result: SubmitAnswer<V>
  ): void;
  readonly log: { readonly intents: ReadonlyArray<SubmittedWrite<Partial<V>>> };
  subscribe(listener: () => void): () => void;
}

/** An `IntentSubmitPort` that answers from a script: see {@link scriptedSubmitPort}. */
export interface ScriptedSubmitPort<V> {
  /** Adds answers to the end of the script. Writes that wait for one get them. */
  answer(...answers: ReadonlyArray<ScriptedAnswer<V>>): void;
  /**
   * Answers the writes of a `createLocalStore`, which has no submit port of its own: each is submitted
   * here and resolved with the answer, and again after a `retry`. Returns the function that ends it.
   */
  serve(store: LocalStoreLike<V>): () => void;
  submit(write: SubmittedWrite<Partial<V>>, signal?: AbortSignal): Promise<SubmitAnswer<V>>;
  /** Every write sent, in order, one that was sent again each time. */
  readonly submitted: ReadonlyArray<SubmittedWrite<Partial<V>>>;
}

/**
 * A submit port for a test, in place of the server. It gives each write that is sent the next of `answers`,
 * whatever the write is. A write sent when none is left waits for {@link ScriptedSubmitPort.answer}, as for a
 * server that is slow.
 *
 * ```ts
 * const server = scriptedSubmitPort<Todo>(
 *   { kind: 'retry', retryAfterMs: 10 },
 *   { kind: 'ack', serverRevision: 2, rebaseSiblings: true, delayMs: 10 }
 * );
 * ```
 */
export function scriptedSubmitPort<V extends object>(
  ...answers: ReadonlyArray<ScriptedAnswer<V>>
): ScriptedSubmitPort<V> {
  const script = [...answers];
  const waiting = new Set<(answer: ScriptedAnswer<V>) => void>();
  const submitted: SubmittedWrite<Partial<V>>[] = [];

  /** The next answer, unless `signal` gives the write up first. */
  function next(signal: AbortSignal | undefined): Promise<ScriptedAnswer<V>> {
    const answer = script.shift();
    if (answer !== undefined) return Promise.resolve(answer);
    return new Promise((resolve, reject) => {
      waiting.add(resolve);
      signal?.addEventListener('abort', () => {
        waiting.delete(resolve);
        reject(signal.reason as Error);
      });
    });
  }

  const port: ScriptedSubmitPort<V> = {
    answer(...more) {
      script.push(...more);
      for (const resolve of waiting) {
        const answer = script.shift();
        if (answer === undefined) return;
        waiting.delete(resolve);
        resolve(answer);
      }
    },
    serve(store) {
      const taken = new Set<string>();
      let isServing = true;
      async function answerTo(write: SubmittedWrite<Partial<V>>): Promise<void> {
        while (isServing) {
          const answer = await port.submit(write);
          if (!isServing) return;
          store.applyServerResult(write.id, answer);
          if (answer.kind !== 'retry') return;
          await pause(answer.retryAfterMs);
        }
      }
      function take(): void {
        for (const write of store.log.intents) {
          if (write.status !== 'pending' || taken.has(write.id)) continue;
          taken.add(write.id);
          void answerTo(write);
        }
      }
      const unsubscribe = store.subscribe(take);
      take();
      return () => {
        isServing = false;
        unsubscribe();
      };
    },
    async submit(write, signal) {
      submitted.push(write);
      const { delayMs, ...answer } = await next(signal);
      if (delayMs !== undefined) await pause(delayMs);
      return answer as SubmitAnswer<V>;
    },
    submitted,
  };
  return port;
}

/** A `SyncSource` a test pushes changes into: see {@link pushedSyncSource}. */
export interface PushedSyncSource {
  /**
   * Delivers a batch to every sink the source was started with, and resolves once each has stored it.
   * Rejects when it was never started, since the batch would reach nobody.
   */
  push(table: string, ...changes: ReadonlyArray<SyncedChange>): Promise<void>;
  start(sink: SyncTarget): Promise<() => void>;
}

/**
 * A sync source for a test, in place of the server's feed. A store handle is the sink:
 *
 * ```ts
 * const feed = pushedSyncSource();
 * await feed.start(store);
 * await feed.push('todos', { op: 'upsert', row: { id, revision: 2, title: 'Changed elsewhere' } });
 * ```
 */
export function pushedSyncSource(): PushedSyncSource {
  const sinks = new Set<SyncTarget>();
  let wasStarted = false;
  return {
    async push(table, ...changes) {
      if (!wasStarted) throw new Error('pushedSyncSource: start it with the store before a push');
      await Promise.all([...sinks].map((sink) => sink.applyChanges(table, changes)));
    },
    async start(sink) {
      wasStarted = true;
      sinks.add(sink);
      return () => {
        sinks.delete(sink);
      };
    },
  };
}

interface SyncStateLike {
  readonly pending: number;
  readonly rejects: ReadonlyArray<{ readonly reason: string }>;
}

/** A store whose writes {@link storeSettled} can wait for. */
export type SettlingStore =
  | { readonly log: { readonly intents: ReadonlyArray<{ readonly status: string }> } }
  | { syncState(): Promise<SyncStateLike> | SyncStateLike };

/** The writes of `store` that still wait for the server. */
async function unanswered(store: SettlingStore): Promise<number> {
  if ('log' in store) {
    return store.log.intents.filter(({ status }) => status === 'queued' || status === 'pending')
      .length;
  }
  const { pending, rejects } = await store.syncState();
  // The store no longer sends these. They stay pending until the user decides.
  return pending - rejects.filter(({ reason }) => reason === 'unanswered').length;
}

/**
 * Resolves once the server has answered every write of `store`: a store handle, a coordinator or a
 * `createLocalStore`. A conflict and a refusal are answers. A write that is sent again after a `retry` has
 * none yet, and one the store has given up as unanswered is not waited for. Rejects after `timeoutMs`,
 * 5000 by default.
 *
 * A store handle sends its writes when `flush` is called, so call that first, and read the rows afterwards
 * with `query`.
 */
export async function storeSettled(
  store: SettlingStore,
  { timeoutMs = 5000 }: { readonly timeoutMs?: number } = {}
): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  for (;;) {
    const left = await Promise.race([unanswered(store), pause(Math.max(0, deadline - Date.now()))]);
    if (left === 0) return;
    if (Date.now() >= deadline) {
      const what =
        left === undefined ? 'the store did not answer' : `${left} of its writes have no answer`;
      throw new Error(`storeSettled: ${what} after ${timeoutMs} ms`);
    }
    await pause(5);
  }
}
