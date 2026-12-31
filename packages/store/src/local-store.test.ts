// Tests for the kernel-lite tier, `createLocalStore`: an in-memory intent-log store that packages
// the existing pure machine (`createLog`/`appendIntent`/`submit`/`project`) plus the time-travel
// utilities (`stepCount`/`logAtStep`), with no Postgres/worker and no `@statebloom/view`
// dependency. These tests assert the four things the tier promises:
//   1. create/seed + `update` advances the projection (AC1: the packaged reconciliation);
//   2. time-travel works out of the box (AC2: `stepCount` grows, a historical step reads the past);
//   3. reactivity: `subscribe` fires and, with an injected structural signal, `.set` is called and
//      reads are current (the `@statebloom/view`-free half of AC1's "signals-reactive
//      projections"; the real-`signal` check is examples/devtools-demo/src/local-store-todo.test.ts);
//   4. the growth path from tier 2 to tier 3 is additive (AC3): the same `NewIntent` specs a local
//      store dispatched reconcile identically through the synced write-path coordinator; transport
//      is added, intents are not rewritten.
// It stays `@statebloom/view`-free on purpose (a trivial structural signal fake stands in for the
// runtime's `signal`), matching the store's own signal-library-agnostic design.

import { describe, expect, it, vi } from 'vitest';
import { asEntityId, asIntentId, asWorkspaceId } from '@statebloom/core';
import {
  createLocalStore,
  plainSignalFactory,
  type LocalStore,
  type SignalFactory,
  type WritableSignal,
} from './local-store.js';
import { rowKey } from './id-key.js';
import { createLog, type IntentLog, type NewIntent } from './intent/machine.js';
import { createWritePathCoordinator, type IntentSubmitPort } from './intent/coordinator.js';
import type { IntentPersistence } from './intent/store.js';

interface Doc {
  status: string;
  title: string;
}

const DOC = asEntityId('doc-1');

// A trivial, `@statebloom/view`-free structural signal: it holds a value, `.set` replaces it, and
// calling it reads the current value. It has none of a real signal's dependency tracking, which is
// enough to show the store treats its state as an injected `WritableSignal` (writes go through
// `.set`, reads go through the call). Checking that a computed re-runs on emit needs a real
// signal and lives in the example package (which may depend on `@statebloom/view`); the kernel
// stays library-agnostic.
function fakeSignalFactory(): SignalFactory {
  return <T>(initial: T): WritableSignal<T> => {
    let current = initial;
    const read = (() => current) as WritableSignal<T>;
    read.set = (next: T) => {
      current = next;
    };
    return read;
  };
}

// A minimal in-memory persistence + a scripted submit port, so the AC3 test can drive the real
// write-path coordinator (the synced tier) headless; same shape as coordinator.test.ts's fakes.
function inMemoryPersistence<V extends object>(): IntentPersistence<V> {
  return {
    async write() {},
  };
}

describe('createLocalStore — create + seed', () => {
  it('projects a seeded base row with no overlay', () => {
    const store = createLocalStore<Doc>({
      signalFactory: plainSignalFactory,
      base: { [DOC]: { value: { title: 'Draft', status: 'todo' }, revision: 3 } },
    });
    expect(store.project(DOC)).toEqual({
      value: { title: 'Draft', status: 'todo' },
      revision: 3,
      optimistic: false,
    });
    expect(store.stepCount()).toBe(0);
  });

  it('projects undefined for an unknown entity', () => {
    const store = createLocalStore<Doc>({ signalFactory: plainSignalFactory });
    expect(store.project(asEntityId('missing'))).toBeUndefined();
  });
});

describe('createLocalStore — update advances the projection', () => {
  it('reflects the latest change as an optimistic overlay', () => {
    const store = createLocalStore<Doc>({
      signalFactory: plainSignalFactory,
      base: { [DOC]: { value: { title: 'Draft', status: 'todo' }, revision: 1 } },
    });
    store.update(DOC, { status: 'in-progress' });
    expect(store.project(DOC)).toEqual({
      value: { title: 'Draft', status: 'in-progress' },
      revision: 1,
      optimistic: true,
    });
  });

  it('synthesizes an optimistic row for an entity with no seeded base', () => {
    const store = createLocalStore<Doc>({ signalFactory: plainSignalFactory });
    store.update(DOC, { title: 'New', status: 'todo' });
    expect(store.project(DOC)).toMatchObject({
      value: { title: 'New', status: 'todo' },
      optimistic: true,
    });
  });

  it('lets the most recent update win over earlier ones for the same entity', () => {
    const store = createLocalStore<Doc>({
      signalFactory: plainSignalFactory,
      base: { [DOC]: { value: { title: 'Draft', status: 'todo' }, revision: 1 } },
    });
    store.update(DOC, { status: 'in-progress' });
    store.update(DOC, { status: 'blocked' });
    expect(store.project(DOC)?.value.status).toBe('blocked');
  });
});

describe('createLocalStore — time-travel out of the box (AC2)', () => {
  it('grows stepCount per update and projects the value as of a historical step', () => {
    const store = createLocalStore<Doc>({
      signalFactory: plainSignalFactory,
      base: { [DOC]: { value: { title: 'Draft', status: 'todo' }, revision: 1 } },
    });
    expect(store.stepCount()).toBe(0);
    store.update(DOC, { status: 'in-progress' });
    store.update(DOC, { status: 'blocked' });
    expect(store.stepCount()).toBe(2);

    // Step 0 = pure base (nothing applied); step 1 = after the first update; step 2 = latest.
    expect(store.projectionAt(DOC, 0)?.value.status).toBe('todo');
    expect(store.projectionAt(DOC, 1)?.value.status).toBe('in-progress');
    expect(store.projectionAt(DOC, 2)?.value.status).toBe('blocked');
  });

  it('exposes the log truncated to a step via logAt', () => {
    const store = createLocalStore<Doc>({ signalFactory: plainSignalFactory });
    store.update(DOC, { title: 'a', status: 'todo' });
    store.update(DOC, { title: 'b', status: 'todo' });
    expect(store.logAt(0).intents).toHaveLength(0);
    expect(store.logAt(1).intents).toHaveLength(1);
    expect(store.logAt(2).intents).toHaveLength(2);
  });
});

describe('createLocalStore — signalFactory is required', () => {
  it('omitting it is a type error and throws a TypeError that names both factories', () => {
    // @ts-expect-error `signalFactory` is required
    expect(() => createLocalStore<Doc>()).toThrow(/signalFactory.*plainSignalFactory/);
    // @ts-expect-error `signalFactory` is required
    expect(() => createLocalStore<Doc>({ base: {} })).toThrow(TypeError);
  });
});

describe('createLocalStore — reactivity', () => {
  it('notifies subscribers with the new log on every emit, and stops after unsubscribe', () => {
    const store = createLocalStore<Doc>({ signalFactory: plainSignalFactory });
    const seen: IntentLog<Doc>[] = [];
    const unsubscribe = store.subscribe((log) => seen.push(log));
    store.update(DOC, { status: 'a', title: 't' });
    store.update(DOC, { status: 'b', title: 't' });
    expect(seen).toHaveLength(2);
    expect(seen[1]?.intents).toHaveLength(2);
    unsubscribe();
    store.update(DOC, { status: 'c', title: 't' });
    expect(seen).toHaveLength(2);
  });

  it('routes state through the injected signal: creates one signal, reads are current after a write', () => {
    let created = 0;
    const base = fakeSignalFactory();
    const counting: SignalFactory = <T>(initial: T): WritableSignal<T> => {
      created += 1;
      return base(initial);
    };
    const store = createLocalStore<Doc>({ signalFactory: counting });
    // The store created exactly one signal (its single piece of reactive state: the current log).
    expect(created).toBe(1);
    store.update(DOC, { status: 'x', title: 't' });
    // The read after the write reflects the new value (`project` reads through the signal).
    expect(store.project(DOC)?.value.status).toBe('x');
  });

  // A minimal tracking signal and effect: a read inside a running effect subscribes it, a write
  // re-runs every subscriber. Enough to tell a tracked read from an untracked one without
  // `@statebloom/view`. Ten nested re-runs means a write is re-running the effect that wrote it.
  function trackingSignals(): { effect(fn: () => void): void; factory: SignalFactory } {
    let observer: (() => void) | null = null;
    let depth = 0;
    const factory: SignalFactory = <T>(initial: T): WritableSignal<T> => {
      let current = initial;
      const subscribers = new Set<() => void>();
      const read = (() => {
        if (observer !== null) subscribers.add(observer);
        return current;
      }) as WritableSignal<T>;
      read.set = (next: T) => {
        current = next;
        // A copy: a re-run subscribes again while this loop runs.
        for (const subscriber of Array.from(subscribers)) subscriber();
      };
      return read;
    };
    const effect = (fn: () => void): void => {
      const run = (): void => {
        if (++depth > 10) throw new Error('the effect re-ran itself: a write subscribed it');
        const previous = observer;
        observer = run;
        try {
          fn();
        } finally {
          observer = previous;
          depth -= 1;
        }
      };
      run();
    };
    return { effect, factory };
  }

  it('writes inside an effect do not subscribe it to the log, so a later unrelated write does not re-run it', () => {
    const { effect, factory } = trackingSignals();
    const store = createLocalStore<Doc>({ signalFactory: factory });
    let runs = 0;
    effect(() => {
      runs += 1;
      const id = store.update(DOC, { title: 'seed', status: 'todo' });
      store.applyServerResult(id, { kind: 'reject' });
      store.acknowledgeReject(id);
    });
    expect(runs).toBe(1);

    store.update(asEntityId('doc-2'), { title: 'unrelated', status: 'todo' });
    expect(runs).toBe(1);
  });

  it('an effect that throws is reported, and costs neither the write nor the other readers', () => {
    const logged = vi.spyOn(console, 'error').mockImplementation(() => {});
    const mistake = new Error('a mistake in the application');
    const { effect, factory } = trackingSignals();
    const store = createLocalStore<Doc>({ signalFactory: factory });
    let isArmed = false;
    effect(() => {
      store.project(DOC);
      if (isArmed) throw mistake;
    });
    const read: number[] = [];
    effect(() => void read.push(store.log.intents.length));
    const told: number[] = [];
    store.subscribe((log) => told.push(log.intents.length));
    isArmed = true;
    const id = store.update(DOC, { title: 'first', status: 'todo' });
    expect(store.log.intents.map((it) => it.id)).toEqual([id]);
    expect(read).toEqual([0, 1]);
    expect(told).toEqual([1]);
    expect(logged).toHaveBeenCalledExactlyOnceWith('[store] a reader failed:', mistake);
    logged.mockRestore();
  });

  it('a read inside an effect still subscribes it to the log', () => {
    const { effect, factory } = trackingSignals();
    const store = createLocalStore<Doc>({ signalFactory: factory });
    const seen: Array<string | undefined> = [];
    effect(() => {
      seen.push(store.project(DOC)?.value.title);
    });
    store.update(DOC, { title: 'first', status: 'todo' });
    expect(seen).toEqual([undefined, 'first']);
  });
});

describe('createLocalStore — additive 2→3 migration (AC3)', () => {
  it('replays the identical intents through the synced coordinator to the same optimistic projection', async () => {
    // The same intents drive both tiers. In a real migration these come from the app's shared
    // NewIntent builders (e.g. reference-consumer's createBookmarkIntent); here they are authored
    // once and the exact same array is fed to each tier, since that identity is what is under test.
    const specs: ReadonlyArray<NewIntent<Doc>> = [
      {
        id: asIntentId('shared-1'),
        entityTable: 'docs',
        entityId: DOC,
        change: { status: 'in-progress' },
        op: 'create',
        expectedRevision: 0,
        auditLabel: 'doc.status.update',
        createdAt: 1,
      },
      {
        id: asIntentId('shared-2'),
        entityTable: 'docs',
        entityId: DOC,
        change: { status: 'blocked' },
        op: 'create',
        expectedRevision: 0,
        auditLabel: 'doc.status.update',
        createdAt: 2,
      },
    ];

    // Tier 2, the in-memory local store: emit the shared specs, no transport at all.
    const local = createLocalStore<Doc>({ signalFactory: plainSignalFactory });
    for (const spec of specs) local.emit(spec);
    const localProjection = local.project(DOC, 'docs');

    // Tier 3, the same specs through the durable write-path coordinator (transport added). The
    // optimistic projection (before any server verdict) must match the local store's exactly:
    // identical intents give identical reconciliation, because both tiers call the same pure `project`.
    const coordinator = createWritePathCoordinator<Doc, string>({
      entities: { docs: 'id' },
      workspaceId: asWorkspaceId('22222222-2222-4222-8222-222222222222'),
      persistence: inMemoryPersistence<Doc>(),
      submit: neverSettlingPort<Doc>(),
      initial: createLog<Doc>(),
    });
    for (const spec of specs) await coordinator.emit(spec);
    const syncedProjection = coordinator.project('docs', DOC);

    expect(syncedProjection).toEqual(localProjection);
    expect(syncedProjection?.optimistic).toBe(true);
    expect(syncedProjection?.value.status).toBe('blocked');
  });
});

describe('the change of a write', () => {
  interface Note {
    at?: Date;
    status?: string | undefined;
    tags?: string[];
    title: string;
  }
  const seeded = () =>
    createLocalStore<Note>({
      base: { [DOC]: { revision: 5, value: { status: 'open', title: 'base' } } },
      signalFactory: plainSignalFactory,
    });

  it('is kept as it was when update was called', () => {
    const store = seeded();
    const change = { tags: ['a'], title: 'first' };
    store.update(DOC, change);
    change.title = 'mutated';
    change.tags.push('b');
    expect(store.project(DOC)?.value).toEqual({ status: 'open', tags: ['a'], title: 'first' });
  });

  it('leaves a field that holds undefined as it was, as in the synced tier', async () => {
    const store = seeded();
    const coordinator = createWritePathCoordinator<Note, string>({
      entities: { local: 'id' },
      initial: store.log,
      persistence: inMemoryPersistence<Note>(),
      submit: neverSettlingPort<Note>(),
      workspaceId: asWorkspaceId('22222222-2222-4222-8222-222222222222'),
    });
    store.update(DOC, { status: undefined, title: 'x' });
    const [intent] = store.log.intents;
    if (intent === undefined) throw new Error('nothing was written');
    expect(intent.change).toStrictEqual({ title: 'x' });
    await coordinator.emit({ ...intent, change: { status: undefined, title: 'x' } });
    expect(store.project(DOC)?.value).toStrictEqual({ status: 'open', title: 'x' });
    expect(store.project(DOC)).toStrictEqual(coordinator.project('local', DOC));
  });

  it('is refused, changing nothing, when JSON cannot store it', () => {
    const store = seeded();
    expect(() => store.update(DOC, { at: new Date(0) })).toThrow(/JSON cannot store.*"at"/);
    expect(store.stepCount()).toBe(0);
  });
});

// A submit port that never resolves within the test: the AC3 test only inspects the optimistic
// projection before any server verdict, so `flush` is never called and this is never awaited.
function neverSettlingPort<V extends object>(): IntentSubmitPort<V> {
  return { submit: () => new Promise<never>(() => {}) };
}

// The server-result seam: `applyServerResult`/`acknowledgeReject` surface the pure machine's confirm/reject
// transitions on the kernel-lite shell, so the local tier can model the full optimistic lifecycle
// (used by examples/react-kernel-demo).
describe('server-result seam (resolve / acknowledgeReject)', () => {
  const seeded = () =>
    createLocalStore<Doc>({
      signalFactory: plainSignalFactory,
      base: { 'doc-1': { revision: 1, value: { title: 'base', status: 'open' } } },
    });

  it('resolve ack confirms a pending intent and its change stays, folded into base', () => {
    const store = seeded();
    const id = store.update(DOC, { title: 'v1' });
    store.applyServerResult(id, { kind: 'ack', serverRevision: 2, rebaseSiblings: true });
    expect(store.project(DOC)).toEqual({
      value: { title: 'v1', status: 'open' },
      revision: 2,
      optimistic: false,
    });
    expect(store.log.intents).toHaveLength(0);
    expect(store.logAt(store.stepCount()).intents.at(-1)?.status).toBe('confirmed');
  });

  it('resolve reject drops the overlay AND records an observable IntentReject (no silent revert)', () => {
    const store = seeded();
    const id = store.update(DOC, { title: 'optimistic' });
    expect(store.project(DOC)?.value.title).toBe('optimistic'); // optimistic overlay visible
    store.applyServerResult(id, { kind: 'reject' });
    expect(store.project(DOC)?.value.title).toBe('base'); // reverted...
    expect(store.log.rejects).toHaveLength(1); // ...but recorded, not silent
    expect(store.log.rejects[0]?.change).toEqual({ title: 'optimistic' });
  });

  it('resolve is a no-op on a non-pending intent', () => {
    const store = seeded();
    const id = store.update(DOC, { title: 'optimistic' });
    store.applyServerResult(id, { kind: 'reject' }); // pending -> rejected
    const before = store.log;
    store.applyServerResult(id, { kind: 'ack', serverRevision: 9, rebaseSiblings: true }); // no longer pending
    expect(store.log).toBe(before);
  });

  it('acknowledgeReject clears the surfaced reject and leaves the projection at base', () => {
    const store = seeded();
    const id = store.update(DOC, { title: 'optimistic' });
    store.applyServerResult(id, { kind: 'reject' });
    store.acknowledgeReject(id);
    expect(store.log.rejects).toHaveLength(0);
    expect(store.project(DOC)?.value.title).toBe('base');
  });
});

// A write held behind an unacknowledged insert, or returned to queued by a `retry` verdict, must be
// submitted again once it is released, and then be resolvable. An edit of a base-less local create
// must target the create's first stored revision, not revision 0, so it is not itself treated as a
// create.
describe('queued intents and edits of a local create', () => {
  // Each intent's lifecycle, read from the step history: the live log lets go of a write once it has
  // settled, the history keeps its last status.
  const statuses = (store: LocalStore<Doc>) =>
    store.logAt(store.stepCount()).intents.map((it) => `${it.status}@${it.expectedRevision}`);

  it('a partial edit of a local create keeps the create fields in the projection', () => {
    const store = createLocalStore<Doc>({ signalFactory: plainSignalFactory });
    store.update(DOC, { title: 'Write the docs', status: 'todo' }); // the create
    store.update(DOC, { status: 'done' }); // a partial edit
    expect(store.project(DOC)?.value).toEqual({ title: 'Write the docs', status: 'done' });
    // The edit targets the first stored revision, not the create's "no row yet" revision 0.
    expect(statuses(store)).toEqual(['pending@0', 'queued@1']);
  });

  it('an edit held behind the create becomes pending on the create ack, and can be rejected', () => {
    const store = createLocalStore<Doc>({ signalFactory: plainSignalFactory });
    const create = store.update(DOC, { title: 'Write the docs', status: 'todo' });
    const edit = store.update(DOC, { status: 'done' });
    expect(store.log.intents.find((it) => it.id === edit)?.status).toBe('queued');

    store.applyServerResult(create, { kind: 'ack', serverRevision: 1, rebaseSiblings: true });
    expect(statuses(store)).toEqual(['confirmed@0', 'pending@1']);

    store.applyServerResult(edit, { kind: 'reject' });
    expect(store.log.rejects.map((r) => r.intentId)).toEqual([edit]);
    expect(store.project(DOC)?.value).toEqual({ title: 'Write the docs', status: 'todo' });
  });

  it('an edit held behind the create becomes pending on the create ack, and can be acked', () => {
    const store = createLocalStore<Doc>({ signalFactory: plainSignalFactory });
    const create = store.update(DOC, { title: 'Write the docs', status: 'todo' });
    const edit = store.update(DOC, { status: 'done' });
    store.applyServerResult(create, { kind: 'ack', serverRevision: 3, rebaseSiblings: true });
    // The ack rebases the held edit onto the revision the create produced, then submits it.
    expect(statuses(store)).toEqual(['confirmed@0', 'pending@3']);
    store.applyServerResult(edit, { kind: 'ack', serverRevision: 4, rebaseSiblings: true });
    expect(statuses(store)).toEqual(['confirmed@0', 'confirmed@3']);
    expect(store.project(DOC)?.value).toEqual({ title: 'Write the docs', status: 'done' });
  });

  it('a rejected create rejects the edit held behind it, recorded', () => {
    const store = createLocalStore<Doc>({ signalFactory: plainSignalFactory });
    const create = store.update(DOC, { title: 'Write the docs', status: 'todo' });
    const edit = store.update(DOC, { status: 'done' });
    store.applyServerResult(create, { kind: 'reject' });
    expect(store.log.rejects.map((r) => r.intentId)).toEqual([create, edit]);
  });

  it('an intent returned to queued by a retry verdict is submitted again and resolvable', () => {
    const store = createLocalStore<Doc>({
      signalFactory: plainSignalFactory,
      base: { [DOC]: { value: { title: 'Draft', status: 'todo' }, revision: 1 } },
    });
    const id = store.update(DOC, { status: 'done' });
    store.applyServerResult(id, { kind: 'retry', retryAfterMs: 100 });
    expect(statuses(store)).toEqual(['pending@1']);
    store.applyServerResult(id, { kind: 'ack', serverRevision: 2, rebaseSiblings: true });
    expect(statuses(store)).toEqual(['confirmed@1']);
  });

  it('resolve commits once: subscribers see the settle and the release together', () => {
    const store = createLocalStore<Doc>({ signalFactory: plainSignalFactory });
    const create = store.update(DOC, { title: 'Write the docs', status: 'todo' });
    store.update(DOC, { status: 'done' });
    const seen: string[][] = [];
    store.subscribe((log) => seen.push(log.intents.map((it) => it.status)));
    store.applyServerResult(create, { kind: 'ack', serverRevision: 1, rebaseSiblings: true });
    // The create's ack folds it into base and lets it go; the released edit is what remains.
    expect(seen).toEqual([['pending']]);
  });

  it('explicit expectedRevision and createdAt metadata are honoured', () => {
    const store = createLocalStore<Doc>({ signalFactory: plainSignalFactory });
    store.update(DOC, { title: 'Write the docs', status: 'todo' });
    store.update(DOC, { status: 'done' }, { expectedRevision: 5, createdAt: 42 });
    expect(store.log.intents.at(-1)).toMatchObject({ expectedRevision: 5, createdAt: 42 });
    store.update(DOC, { title: 'later' }, { expectedRevision: 0 });
    expect(store.log.intents.at(-1)?.expectedRevision).toBe(0);
  });

  it('an edit of a seeded base still defaults to the base revision', () => {
    const store = createLocalStore<Doc>({
      signalFactory: plainSignalFactory,
      base: { [DOC]: { value: { title: 'Draft', status: 'todo' }, revision: 1 } },
    });
    store.update(DOC, { status: 'done' });
    expect(statuses(store)).toEqual(['pending@1']);
  });

  it('a base row at revision 0 is refused', () => {
    expect(() =>
      createLocalStore<Doc>({
        signalFactory: plainSignalFactory,
        base: { [DOC]: { value: { title: 'Draft', status: 'todo' }, revision: 0 } },
      })
    ).toThrow(/revision 0.*means no row yet/);
  });

  it('a base with one UUID in two spellings is refused', () => {
    const id = '0f8fad5b-d9cb-469f-a165-70867728950e';
    const value = { title: 'Draft', status: 'todo' };
    const seeded = (...ids: string[]) =>
      createLocalStore<Doc>({
        signalFactory: plainSignalFactory,
        base: Object.fromEntries(ids.map((it, n) => [it, { revision: 9 - n, value }])),
      });
    expect(() => seeded(id, id.toUpperCase())).toThrow(/two spellings/);
    expect(seeded(id, 'doc-1', 'DOC-1').log.base.size).toBe(3);
  });

  it('a create at revision 0 with no base still works, an edit at 0 of an existing base throws', () => {
    const store = createLocalStore<Doc>({ signalFactory: plainSignalFactory });
    store.update(DOC, { title: 'Draft', status: 'todo' });
    expect(statuses(store)).toEqual(['pending@0']);
    const seeded = createLocalStore<Doc>({
      signalFactory: plainSignalFactory,
      base: { [DOC]: { value: { title: 'Draft', status: 'todo' }, revision: 1 } },
    });
    expect(() => seeded.update(DOC, { status: 'done' }, { expectedRevision: 0 })).toThrow(
      /a create of a row that exists/
    );
  });

  it('edits to different fields of a revision-1 base all land', () => {
    const store = createLocalStore<Doc>({
      signalFactory: plainSignalFactory,
      base: { [DOC]: { value: { title: 'Draft', status: 'todo' }, revision: 1 } },
    });
    const a = store.update(DOC, { title: 'A' });
    store.update(DOC, { status: 'done' });
    store.applyServerResult(a, { kind: 'ack', serverRevision: 2, rebaseSiblings: true });
    expect(store.log.intents).toHaveLength(1);
    expect(store.log.intents[0]?.change).toEqual({ status: 'done' });
  });
});

describe('growth path into the synced tier', () => {
  interface Todo {
    done: boolean;
  }
  const persistence: IntentPersistence<Todo> = {
    async write() {},
  };

  it('a non-semantic auditLabel throws the coordinator message at the first tier', () => {
    const local = createLocalStore<Todo>({ signalFactory: plainSignalFactory });
    expect(() =>
      local.update(asEntityId('todo-1'), { done: true }, { auditLabel: 'toggleTodo' })
    ).toThrow('intent for todo-1 has a non-semantic auditLabel: "toggleTodo"');
    expect(local.log.intents).toEqual([]);
  });

  it('a default-options intent is accepted by the coordinator with a UUID id', async () => {
    const local = createLocalStore<Todo>({
      entityTable: 'todos',
      signalFactory: plainSignalFactory,
    });
    local.update(asEntityId('todo-1'), { done: true });
    const [recorded] = local.log.intents;
    if (recorded === undefined) throw new Error('local store recorded nothing');
    expect(recorded.id).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/);
    const coordinator = createWritePathCoordinator<Todo, string>({
      entities: { todos: 'id' },
      persistence,
      submit: { submit: async () => ({ kind: 'ack', serverRevision: 1, rebaseSiblings: true }) },
      workspaceId: asWorkspaceId('7d1f3c2a-5b6e-4f80-9a1b-2c3d4e5f6a7b'),
    });
    await expect(coordinator.emit(recorded)).resolves.toBeUndefined();
  });
  //: enforced by the runtime check in AC1, not by a type-level constraint, which would be a breaking surface change.
});

// With no sync, the store itself is the handoff: an acknowledged write folds into base and a
// superseded write leaves the log. Otherwise the log, and with it each `project`/`update`, would
// grow with the session.
describe('the live log lets go of settled intents', () => {
  const N = 2000;
  const seeded = (options: { historyLimit?: number } = {}) =>
    createLocalStore<Doc>({
      signalFactory: plainSignalFactory,
      ...options,
      base: { [DOC]: { value: { title: '', status: 'todo' }, revision: 1 } },
    });

  it('n acknowledged updates leave no intent behind and project the latest, non-optimistic value', () => {
    const store = seeded();
    for (let i = 0; i < N; i++) {
      const id = store.update(DOC, { title: `t${i}` });
      store.applyServerResult(id, { kind: 'ack', serverRevision: i + 2, rebaseSiblings: true });
    }
    expect(store.log.intents).toHaveLength(0);
    expect(store.project(DOC)).toEqual({
      value: { title: `t${N - 1}`, status: 'todo' },
      revision: N + 1,
      optimistic: false,
    });
  });

  it('an ack at a revision base already holds still lands its change', () => {
    const store = createLocalStore<Doc>({
      signalFactory: plainSignalFactory,
      base: { [DOC]: { value: { title: 'Draft', status: 'todo' }, revision: 1 } },
    });
    store.applyServerResult(store.update(DOC, { title: 'Final' }), {
      kind: 'ack',
      serverRevision: 1,
      rebaseSiblings: true,
    });
    store.applyServerResult(store.update(DOC, { status: 'done' }), {
      kind: 'ack',
      serverRevision: 1,
      rebaseSiblings: true,
    });
    expect(store.log.intents).toHaveLength(0);
    expect(store.project(DOC)).toEqual({
      value: { title: 'Final', status: 'done' },
      revision: 1,
      optimistic: false,
    });
  });

  it('an acknowledged create becomes the base the edits queued behind it overlay', () => {
    const store = createLocalStore<Doc>({ signalFactory: plainSignalFactory });
    const create = store.update(DOC, { title: 'Write the docs', status: 'todo' });
    const edit = store.update(DOC, { status: 'done' });
    store.applyServerResult(create, { kind: 'ack', serverRevision: 1, rebaseSiblings: true });
    expect(store.log.base.get(rowKey('local', DOC))).toMatchObject({
      value: { title: 'Write the docs', status: 'todo' },
      revision: 1,
    });
    expect(
      store.log.intents.map((it) => `${it.id === edit ? 'edit' : it.id}:${it.status}`)
    ).toEqual(['edit:pending']);
    expect(store.project(DOC)?.value).toEqual({ title: 'Write the docs', status: 'done' });
  });

  it('a transport-less store keeps a bounded live log for repeated writes to the same keys', () => {
    const store = seeded();
    for (let i = 0; i < N; i++) store.update(DOC, { title: `t${i}` });
    // The first write is in flight and the latest waits behind it; every write in between
    // was superseded and let go.
    expect(store.log.intents.map((it) => it.status)).toEqual(['pending', 'queued']);
    expect(store.project(DOC)?.value.title).toBe(`t${N - 1}`);
  });

  it('stepCount/logAt/projectionAt read every step of the retained history', () => {
    const store = seeded();
    store.applyServerResult(store.update(DOC, { title: 'a' }), {
      kind: 'ack',
      serverRevision: 2,
      rebaseSiblings: true,
    });
    store.update(DOC, { title: 'b' }); // in flight
    store.update(DOC, { title: 'c' }); // queued behind b
    store.update(DOC, { title: 'd' }); // supersedes c
    expect(store.log.intents.map((it) => it.change.title)).toEqual(['b', 'd']);
    expect(store.stepCount()).toBe(4);
    expect(store.logAt(4).intents.map((it) => `${it.change.title}:${it.status}`)).toEqual([
      'a:confirmed',
      'b:pending',
      'c:superseded',
      'd:queued',
    ]);
    expect([0, 1, 2, 3, 4].map((step) => store.projectionAt(DOC, step)?.value.title)).toEqual([
      '',
      'a',
      'b',
      'b',
      'd',
    ]);
  });

  it('historyLimit keeps the newest steps, the oldest settled one folded into the history base', () => {
    const store = seeded({ historyLimit: 2 });
    for (let i = 0; i < 5; i++) {
      store.applyServerResult(store.update(DOC, { title: `t${i}` }), {
        kind: 'ack',
        serverRevision: i + 2,
        rebaseSiblings: true,
      });
    }
    expect(store.stepCount()).toBe(2);
    expect([0, 1, 2].map((step) => store.projectionAt(DOC, step)?.value.title)).toEqual([
      't2',
      't3',
      't4',
    ]);
  });

  it('historyLimit never drops a step still in flight; superseded steps go first', () => {
    const store = seeded({ historyLimit: 2 });
    for (let i = 0; i < 5; i++) store.update(DOC, { title: `t${i}` });
    expect(
      store.logAt(store.stepCount()).intents.map((it) => `${it.change.title}:${it.status}`)
    ).toEqual(['t0:pending', 't4:queued']);
    expect([0, 1, 2].map((step) => store.projectionAt(DOC, step)?.value.title)).toEqual([
      '',
      't0',
      't4',
    ]);
  });

  it('a listener that writes leaves later listeners on the current log', () => {
    const store = createLocalStore<Doc>({ signalFactory: plainSignalFactory });
    let wrote = false;
    store.subscribe(() => {
      if (wrote) return;
      wrote = true;
      store.update(DOC, { title: 'second' });
    });
    const seen: IntentLog<Doc>[] = [];
    store.subscribe((log) => seen.push(log));
    store.update(DOC, { title: 'first' });
    expect(seen.at(-1)).toBe(store.log);
    expect(seen.at(-1)?.intents).toHaveLength(2);
  });

  it('a listener that throws is reported, and costs neither the write nor the next listener', () => {
    const logged = vi.spyOn(console, 'error').mockImplementation(() => {});
    const mistake = new Error('a mistake in the application');
    const store = createLocalStore<Doc>({ signalFactory: plainSignalFactory });
    store.subscribe(() => {
      throw mistake;
    });
    const seen: IntentLog<Doc>[] = [];
    store.subscribe((log) => seen.push(log));
    const id = store.update(DOC, { title: 'first' });
    expect(seen.map((log) => log.intents.map((it) => it.id))).toEqual([[id]]);
    expect(logged).toHaveBeenCalledExactlyOnceWith('[store] a listener failed:', mistake);
    logged.mockRestore();
  });

  it('a listener that subscribes itself again is called once per write', () => {
    const store = createLocalStore<Doc>({ signalFactory: plainSignalFactory });
    let calls = 0;
    let off = (): void => {};
    const listener = (): void => {
      calls += 1;
      if (calls > 10) return; // else a failure would never end
      off();
      off = store.subscribe(listener);
    };
    off = store.subscribe(listener);
    store.update(DOC, { title: 'x' });
    expect(calls).toBe(1);
    store.update(DOC, { title: 'y' });
    expect(calls).toBe(2);
  });

  it('a listener that another one unsubscribes meanwhile is not called', () => {
    const store = createLocalStore<Doc>({ signalFactory: plainSignalFactory });
    let calls = 0;
    let off = (): void => {};
    store.subscribe(() => off());
    off = store.subscribe(() => (calls += 1));
    store.update(DOC, { title: 'x' });
    expect(calls).toBe(0);
  });

  it('without reentrancy each listener is called once per write', () => {
    const store = createLocalStore<Doc>({ signalFactory: plainSignalFactory });
    let a = 0;
    let b = 0;
    store.subscribe(() => a++);
    store.subscribe(() => b++);
    store.update(DOC, { title: 'x' });
    expect([a, b]).toEqual([1, 1]);
  });
});

describe('surfaced conflicts (clearConflict / adoptConflict)', () => {
  const seeded = () =>
    createLocalStore<Doc>({
      signalFactory: plainSignalFactory,
      base: { 'doc-1': { revision: 1, value: { title: 'base', status: 'open' } } },
    });
  const conflict = (store: LocalStore<Doc>, title = 'mine') => {
    const id = store.update(DOC, { title });
    store.applyServerResult(id, {
      kind: 'conflict',
      serverRevision: 5,
      serverValue: { title: 'theirs', status: 'done' },
    });
    return id;
  };

  it('clearConflict drops the conflict and its intent and keeps the base', () => {
    const store = seeded();
    const id = conflict(store);
    expect(store.log.conflicts).toHaveLength(1);
    store.clearConflict(id);
    expect(store.log.conflicts).toHaveLength(0);
    expect(store.log.intents).toHaveLength(0);
    expect(store.project(DOC)).toEqual({
      value: { title: 'base', status: 'open' },
      revision: 1,
      optimistic: false,
    });
    expect(store.logAt(store.stepCount()).intents.some((it) => it.id === id)).toBe(false);
  });

  it('adoptConflict keeps the base when the conflict holds no server row', () => {
    for (const serverValue of [null, undefined, 'theirs', []]) {
      const store = seeded();
      const id = store.update(DOC, { title: 'mine' });
      store.applyServerResult(id, {
        kind: 'conflict',
        serverRevision: 5,
        serverValue: serverValue as never,
      });
      store.adoptConflict(id);
      expect(store.log.conflicts).toHaveLength(0);
      expect(store.project(DOC)?.value).toEqual({ title: 'base', status: 'open' });
      expect(store.projectionAt(DOC, store.stepCount())?.value).toEqual({
        title: 'base',
        status: 'open',
      });
    }
  });

  it('adoptConflict makes the server row the base and clears the conflict', () => {
    const store = seeded();
    const id = conflict(store);
    store.adoptConflict(id);
    expect(store.log.conflicts).toHaveLength(0);
    expect(store.log.intents).toHaveLength(0);
    expect(store.project(DOC)).toEqual({
      value: { title: 'theirs', status: 'done' },
      revision: 5,
      optimistic: false,
    });
    expect(store.projectionAt(DOC, store.stepCount())).toEqual(store.project(DOC));
  });

  it('a write that keeps mine goes over the server row, so a later edit overwrites none of it', () => {
    const store = seeded();
    const id = conflict(store);
    const mine = store.update(DOC, { title: 'mine' }, { expectedRevision: 5 });
    expect(store.project(DOC)?.value).toEqual({ title: 'mine', status: 'done' });
    store.clearConflict(id);
    store.applyServerResult(mine, { kind: 'ack', serverRevision: 6, rebaseSiblings: true });
    expect(store.project(DOC)).toEqual({
      value: { title: 'mine', status: 'done' },
      revision: 6,
      optimistic: false,
    });
    expect(store.projectionAt(DOC, store.stepCount())?.value).toEqual(store.project(DOC)?.value);
  });

  it('adoptConflict brings back no row that was deleted since', () => {
    const store = seeded();
    const id = conflict(store);
    const remove = store.emit({
      auditLabel: 'doc.delete',
      change: {},
      entityId: DOC,
      entityTable: 'local',
      expectedRevision: 5,
      id: asIntentId('remove'),
      op: 'delete',
      createdAt: 1,
    });
    store.applyServerResult(remove, { kind: 'ack', serverRevision: 6, rebaseSiblings: true });
    store.adoptConflict(id);
    expect(store.log.conflicts).toEqual([]);
    expect(store.project(DOC)).toBeUndefined();
    expect(store.projectionAt(DOC, store.stepCount())).toBeUndefined();
  });

  describe('about a row that was deleted and made again, beside an older conflict', () => {
    /** The server starts again at revision 1; its row is then changed by somebody else, to revision 2. */
    function recreated(oldRevision = 5) {
      const store = createLocalStore<Doc>({
        signalFactory: plainSignalFactory,
        base: { 'doc-1': { revision: 1, value: { title: 'base', status: 'open' } } },
      });
      const old = store.update(DOC, { title: 'mine' });
      store.applyServerResult(old, {
        kind: 'conflict',
        serverRevision: oldRevision,
        serverValue: { title: 'deleted since', status: 'deleted since' },
      });
      const remove = store.emit({
        auditLabel: 'doc.delete',
        change: {},
        entityId: DOC,
        entityTable: 'local',
        expectedRevision: oldRevision,
        id: asIntentId('remove'),
        op: 'delete',
        createdAt: 1,
      });
      store.applyServerResult(remove, { kind: 'ack', serverRevision: 7, rebaseSiblings: true });
      const again = store.update(DOC, { title: 'again', status: 'open' });
      store.applyServerResult(again, { kind: 'ack', serverRevision: 1, rebaseSiblings: true });
      const edit = store.update(DOC, { title: 'mine again' });
      store.applyServerResult(edit, {
        kind: 'conflict',
        serverRevision: 2,
        serverValue: { title: 'again', status: 'theirs' },
      });
      return { edit, old, store };
    }

    it('adoptConflict takes the new row, and never the deleted one', () => {
      const { edit, old, store } = recreated();
      store.adoptConflict(edit);
      const value = { title: 'again', status: 'theirs' };
      const adopted = { optimistic: false, revision: 2, value };
      expect(store.project(DOC)).toEqual(adopted);
      expect(store.projectionAt(DOC, store.stepCount())).toEqual(adopted);
      store.adoptConflict(old);
      expect(store.project(DOC)).toEqual(adopted);
      expect(store.log.conflicts).toEqual([]);
    });

    // At 2 the deleted row had the revision the new one has now.
    it.each([5, 2])('a write that keeps mine goes over the new row (deleted at %d)', (revision) => {
      const { edit, store } = recreated(revision);
      const mine = store.update(DOC, { title: 'mine again' }, { expectedRevision: 2 });
      store.clearConflict(edit);
      store.applyServerResult(mine, { kind: 'ack', serverRevision: 3, rebaseSiblings: true });
      expect(store.project(DOC)).toEqual({
        optimistic: false,
        revision: 3,
        value: { title: 'mine again', status: 'theirs' },
      });
      expect(store.projectionAt(DOC, store.stepCount())?.value).toEqual(store.project(DOC)?.value);
    });
  });

  it('a later write after adopting is computed against the adopted revision', () => {
    const store = seeded();
    store.adoptConflict(conflict(store));
    const next = store.update(DOC, { title: 'again' });
    expect(store.log.intents.find((it) => it.id === next)?.expectedRevision).toBe(5);
    expect(store.project(DOC)?.value).toEqual({ title: 'again', status: 'done' });
  });

  it('is a no-op for an unknown id or a second call, keeping the log identity', () => {
    const store = seeded();
    const id = conflict(store);
    store.clearConflict(id);
    const before = store.log;
    store.clearConflict(id);
    store.adoptConflict(id);
    store.adoptConflict(asIntentId('unknown'));
    expect(store.log).toBe(before);
  });

  it('adoptConflict does not regress a base that is already newer', () => {
    const store = seeded();
    const id = conflict(store);
    // Move doc-1 past the conflict's revision through a confirmed write.
    const ahead = store.update(DOC, { status: 'later' }, { expectedRevision: 1 });
    store.applyServerResult(ahead, { kind: 'ack', serverRevision: 7, rebaseSiblings: false });
    store.adoptConflict(id);
    expect(store.log.conflicts).toHaveLength(0);
    expect(store.project(DOC)?.revision).toBe(7);
  });

  it('an unsettled write for the entity keeps overlaying the adopted row', () => {
    const store = seeded();
    const id = conflict(store);
    const other = store.update(DOC, { status: 'draft' });
    store.adoptConflict(id);
    expect(store.log.intents.map((it) => it.id)).toEqual([other]);
    expect(store.project(DOC)?.value).toEqual({ title: 'theirs', status: 'draft' });
    expect(store.project(DOC)?.optimistic).toBe(true);
  });

  it('notifies subscribers once per clear', () => {
    const store = seeded();
    const id = conflict(store);
    let calls = 0;
    store.subscribe(() => (calls += 1));
    store.clearConflict(id);
    expect(calls).toBe(1);
  });
});
