import { describe, expect, it, onTestFinished, vi } from 'vitest';
import { asEntityId, asIntentId } from '@statebloom/core';
import {
  createLocalStore,
  plainSignalFactory,
  type InspectionSnapshot,
  StoreHandle,
} from '@statebloom/store';
import {
  entitiesInLog,
  createLocalStoreIntentLogSource,
  createStaticIntentLogSource,
  createSyncedStoreIntentLogSourceFromHandle,
} from './intent-log-source.js';

interface Todo {
  readonly status: string;
  readonly title: string;
}

const TASK_A = asEntityId('task-a');
const TASK_B = asEntityId('task-b');

function seededStore() {
  return createLocalStore<Todo>({
    signalFactory: plainSignalFactory,
    base: {
      [TASK_A]: { value: { title: 'A', status: 'todo' }, revision: 1 },
      [TASK_B]: { value: { title: 'B', status: 'todo' }, revision: 1 },
    },
  });
}

describe('createLocalStoreIntentLogSource (full fidelity)', () => {
  it('exposes the live IntentLog and reports full fidelity', () => {
    const store = seededStore();
    const source = createLocalStoreIntentLogSource(store);
    expect(source.fidelity).toBe('full');
    expect(source.getLog().intents).toHaveLength(0);

    store.update(TASK_A, { status: 'in-progress' });
    expect(source.getLog().intents).toHaveLength(1);
  });

  it('fires subscribe on every update', () => {
    const store = seededStore();
    const source = createLocalStoreIntentLogSource(store);
    const listener = vi.fn();
    const off = source.subscribe(listener);

    store.update(TASK_A, { status: 'in-progress' });
    store.update(TASK_B, { status: 'done' });
    expect(listener).toHaveBeenCalledTimes(2);

    off();
    store.update(TASK_A, { status: 'blocked' });
    expect(listener).toHaveBeenCalledTimes(2); // no more after unsubscribe
  });
});

describe('createStaticIntentLogSource (fixed log)', () => {
  it('serves a fixed log with a no-op subscribe', () => {
    const store = seededStore();
    store.update(TASK_A, { status: 'done' });
    const source = createStaticIntentLogSource(store.log);
    expect(source.fidelity).toBe('full');
    expect(source.getLog().intents).toHaveLength(1);
    // no-op subscribe never fires and unsubscribes cleanly
    const off = source.subscribe(() => {
      throw new Error('static source must not notify');
    });
    expect(() => off()).not.toThrow();
  });
});

describe('entitiesInLog', () => {
  it('lists base entities first, then intent-only entities, in stable order', () => {
    const store = seededStore();
    const TASK_C = asEntityId('task-c');
    store.update(TASK_C, { status: 'new' }); // an entity that only appears in an intent
    expect(entitiesInLog(store.log).map((it) => it.entityId)).toEqual([TASK_A, TASK_B, TASK_C]);
  });

  it('lists an id once for each table that has it', () => {
    const store = seededStore();
    store.emit({
      auditLabel: 'note.create',
      change: { status: 'new' },
      entityId: TASK_A,
      entityTable: 'notes',
      op: 'create',
      expectedRevision: 0,
      id: asIntentId('note-a'),
      createdAt: 1,
    });
    expect(entitiesInLog(store.log)).toEqual([
      { entityId: TASK_A, entityTable: 'local' },
      { entityId: TASK_B, entityTable: 'local' },
      { entityId: TASK_A, entityTable: 'notes' },
    ]);
  });
});

describe('createSyncedStoreIntentLogSource (redaction boundary)', () => {
  const SNAP: InspectionSnapshot = {
    intents: [
      {
        id: 'intent-1',
        entityId: 'e1',
        auditLabel: 'task.status.update',
        status: 'rejected',
        createdAt: 1,
        change: {} as never,
      },
    ],
    conflicts: [],
    subscriptions: [],
    traces: [],
  };

  function fakeHandle() {
    const handle = { inspect: vi.fn(async () => SNAP) } as unknown as StoreHandle;
    return { handle };
  }

  it('reports redacted fidelity and serves the redacted intent list', async () => {
    const { handle } = fakeHandle();
    const source = createSyncedStoreIntentLogSourceFromHandle(handle);
    expect(source.fidelity).toBe('redacted');

    // The first subscriber starts a real `setInterval` poll; it must stop with the test, not run on
    // into the next file of this worker.
    onTestFinished(source.subscribe(() => {}));
    await Promise.resolve();
    await Promise.resolve();
    expect(source.getIntents()).toHaveLength(1);
    expect(source.getIntents()[0]?.auditLabel).toBe('task.status.update');
  });
});
