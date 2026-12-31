// `createLocalStore` keeps its writes apart by entity: what a write costs and whom it wakes follow
// that entity alone, however many others the store holds. Both are counted, never timed.
import { describe, expect, it } from 'vitest';
import { asEntityId, asIntentId, type EntityId, type IntentId } from '@statebloom/core';
import {
  createLocalStore,
  plainSignalFactory,
  type LocalStore,
  type SignalFactory,
  type WritableSignal,
} from './local-store.js';
import { countVisits } from './test/count-visits.js';

interface Doc {
  title: string;
}

/** A tracking signal and effect, enough to count which readers a write re-runs. */
function trackingSignals(): { effect(read: () => void): () => number; factory: SignalFactory } {
  let observer: (() => void) | null = null;
  const factory: SignalFactory = <T>(initial: T): WritableSignal<T> => {
    let current = initial;
    const subscribers = new Set<() => void>();
    const read = (() => {
      if (observer !== null) subscribers.add(observer);
      return current;
    }) as WritableSignal<T>;
    read.set = (next: T) => {
      if (Object.is(next, current)) return;
      current = next;
      for (const subscriber of Array.from(subscribers)) subscriber();
    };
    return read;
  };
  return {
    factory,
    /** Runs `read` now and after each write to what it read; returns how often it ran since. */
    effect(read) {
      let runs = -1;
      const run = (): void => {
        runs += 1;
        const previous = observer;
        observer = run;
        try {
          read();
        } finally {
          observer = previous;
        }
      };
      run();
      return () => runs;
    },
  };
}

/** A store in which `count` entities were each created and edited, and nothing was answered. */
function unanswered(count: number, factory: SignalFactory = plainSignalFactory) {
  const store = createLocalStore<Doc>({ signalFactory: factory });
  const ids = Array.from({ length: count }, (_, i) => asEntityId(`doc-${i}`));
  const creates = ids.map((id) => {
    const create = store.update(id, { title: 'created' });
    store.update(id, { title: 'edited' });
    return create;
  });
  return { store, ids, creates };
}

/** What one write, one answer and one read of the first entity visit. */
function work(count: number): { project: number; resolve: number; update: number } {
  // No `subscribe` and no read of `log`: either builds the whole log, which lists every entity.
  const { store, ids, creates } = unanswered(count);
  const id = ids[0] as EntityId;
  const create = creates[0] as IntentId;
  return {
    update: countVisits(() => store.update(id, { title: 'once more' })),
    resolve: countVisits(() =>
      store.applyServerResult(create, { kind: 'ack', serverRevision: 1, rebaseSiblings: true })
    ),
    project: countVisits(() => store.project(id)),
  };
}

describe('the work of a write', () => {
  // With the log as one value, one write here visited 319,521 elements at 250 entities, 1,264,021
  // at 500 and 5,028,021 at 1,000, and one `project` 1,012, 2,012 and 4,012.
  it('does not grow with the number of other entities', () => {
    const few = work(100);
    expect(work(2000)).toEqual(few);
    expect(few.update).toBeLessThan(200);
    expect(few.resolve).toBeLessThan(200);
    expect(few.project).toBeLessThan(50);
  });
});

describe('the work of clearing a notice', () => {
  /** What dismissing one refused and one conflicting write visits, behind `count` other steps. */
  function dismissals(count: number): { acknowledge: number; clear: number } {
    const store = createLocalStore<Doc>({ signalFactory: plainSignalFactory });
    for (let i = 0; i < count; i++) store.update(asEntityId(`doc-${i}`), { title: 'created' });
    const refused = store.update(asEntityId('refused'), { title: 'x' });
    const conflicting = store.update(asEntityId('conflicting'), { title: 'x' });
    store.applyServerResult(refused, { kind: 'reject' });
    store.applyServerResult(conflicting, {
      kind: 'conflict',
      serverRevision: 2,
      serverValue: { title: 'theirs' },
    });
    const visits = {
      acknowledge: countVisits(() => store.acknowledgeReject(refused)),
      clear: countVisits(() => store.clearConflict(conflicting)),
    };
    expect(store.stepCount()).toBe(count);
    return visits;
  }

  it('does not grow with the length of the history', () => {
    const few = dismissals(100);
    expect(dismissals(5000)).toEqual(few);
    expect(few.acknowledge).toBeLessThan(50);
    expect(few.clear).toBeLessThan(50);
  });
});

describe('the readers a write wakes', () => {
  it('are those of its entity, and those of the log and its history', () => {
    const { effect, factory } = trackingSignals();
    const { store, ids } = unanswered(3, factory);
    const [first, second] = ids as [EntityId, EntityId];
    const runs = {
      first: effect(() => void store.project(first)),
      second: effect(() => void store.project(second)),
      absent: effect(() => void store.project(asEntityId('doc-new'))),
      log: effect(() => void store.log),
      logAt: effect(() => void store.logAt(1)),
      stepCount: effect(() => void store.stepCount()),
    };

    store.update(first, { title: 'mine' });

    const counted = Object.entries(runs).map(([name, read]) => [name, read()]);
    expect(Object.fromEntries(counted)).toEqual({
      first: 1,
      second: 0,
      absent: 0,
      log: 1,
      logAt: 1,
      stepCount: 1,
    });

    store.update(asEntityId('doc-new'), { title: 'created' });
    expect(runs.absent()).toBe(1);
  });
});

describe('the log over several entities', () => {
  const titles = (store: LocalStore<Doc>): unknown[] =>
    store.log.intents.map((it) => `${it.entityId}:${it.change.title}`);

  it('lists the writes in the order they were made, after some left it', () => {
    const { store, ids, creates } = unanswered(2);
    const [first] = ids as [EntityId];
    store.applyServerResult(creates[0] as IntentId, {
      kind: 'ack',
      serverRevision: 1,
      rebaseSiblings: true,
    });
    store.update(first, { title: 'later' });

    expect(titles(store)).toEqual(['doc-0:edited', 'doc-1:created', 'doc-1:edited', 'doc-0:later']);
  });

  it('orders a write with an old createdAt after the unsettled writes of other entities', () => {
    const store = createLocalStore<Doc>({ signalFactory: plainSignalFactory });
    store.update(asEntityId('doc-1'), { title: 'a' }, { createdAt: 100 });
    store.update(asEntityId('doc-2'), { title: 'b' }, { createdAt: 5 });

    expect(store.log.intents.map((it) => it.createdAt)).toEqual([100, 101]);
  });

  it('refuses an id that another write in the log has', () => {
    const store = createLocalStore<Doc>({ signalFactory: plainSignalFactory });
    const id = asIntentId('same');
    store.update(asEntityId('doc-1'), { title: 'a' }, { id });

    expect(() => store.update(asEntityId('doc-2'), { title: 'b' }, { id })).toThrow(/already/);
    expect(titles(store)).toEqual(['doc-1:a']);
  });

  it('refuses the id of a write that has settled, whose step the history keeps', () => {
    const store = createLocalStore<Doc>({ signalFactory: plainSignalFactory });
    const doc = asEntityId('doc-1');
    const id = asIntentId('same');
    store.update(doc, { title: 'a' }, { id });
    store.applyServerResult(id, { kind: 'ack', serverRevision: 1, rebaseSiblings: true });
    expect(store.log.intents).toEqual([]);

    expect(() => store.update(doc, { title: 'b' }, { id })).toThrow(/already/);
    expect(store.projectionAt(doc, 1)?.value.title).toBe('a');
    expect(store.stepCount()).toBe(1);
  });
});
