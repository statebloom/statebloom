// Throwaway probes of createLocalStore (#692 review). A failing test is a finding.
import { asEntityId, asWorkspaceId, type IntentId } from '@statebloom/core';
import { computed, effect, signal } from '@statebloom/view';
import { describe, expect, it, vi } from 'vitest';
import { createWritePathCoordinator } from './intent/coordinator.js';
import { createLocalStore, plainSignalFactory } from './local-store.js';

interface Doc {
  status?: string | undefined;
  title: string;
  tags?: string[];
}
const DOC = asEntityId('doc-1');
const seeded = (revision = 5) =>
  createLocalStore<Doc>({
    base: { [DOC]: { revision, value: { status: 'open', title: 'base' } } },
    signalFactory: plainSignalFactory,
  });
const ack = (serverRevision: number) =>
  ({ kind: 'ack', rebaseSiblings: true, serverRevision }) as const;

describe('a row deleted and made again while an old conflict is still listed', () => {
  function recreated() {
    const store = seeded(5);
    const old = store.update(DOC, { title: 'mine' });
    store.applyServerResult(old, {
      kind: 'conflict',
      serverRevision: 6,
      serverValue: { status: 'open', title: 'theirs' },
    }); // left for later
    const gone = store.emit({
      auditLabel: 'doc.delete',
      change: {},
      createdAt: 1,
      entityId: DOC,
      entityTable: 'local',
      expectedRevision: 6,
      id: 'delete-1' as never,
      op: 'delete',
    });
    store.applyServerResult(gone, ack(7));
    expect(store.project(DOC)).toBeUndefined();
    store.applyServerResult(store.update(DOC, { status: 'open', title: 'again' }), ack(1));
    const edit = store.update(DOC, { title: 'mine again' });
    store.applyServerResult(edit, {
      kind: 'conflict',
      serverRevision: 2,
      serverValue: { status: 'closed by them', title: 'again' },
    });
    return { edit, store };
  }

  it('"use theirs" takes the row the server sent', () => {
    const { edit, store } = recreated();
    store.adoptConflict(edit);
    expect(store.project(DOC)).toMatchObject({
      revision: 2,
      value: { status: 'closed by them', title: 'again' },
    });
  });

  it('"keep mine" goes over the row the server sent', () => {
    const { edit, store } = recreated();
    const kept = store.update(DOC, { title: 'mine again' }, { expectedRevision: 2 });
    store.clearConflict(edit);
    store.applyServerResult(kept, ack(3));
    // What the server holds at revision 3.
    expect(store.project(DOC)).toEqual({
      optimistic: false,
      revision: 3,
      value: { status: 'closed by them', title: 'mine again' },
    });
  });

  it('and the next edit overwrites nothing of theirs without a conflict', () => {
    const { edit, store } = recreated();
    // The server at revision 2, which judges by the revision alone.
    let server = { revision: 2, value: { status: 'closed by them', title: 'again' } as Doc };
    const send = (id: IntentId): string => {
      const it = store.log.intents.find((own) => own.id === id);
      if (it === undefined) throw new Error('not in the log');
      if (it.expectedRevision !== server.revision) return 'conflict';
      server = { revision: server.revision + 1, value: { ...server.value, ...it.change } };
      store.applyServerResult(id, ack(server.revision));
      return 'ack';
    };
    const kept = store.update(DOC, { title: 'mine again' }, { expectedRevision: 2 });
    store.clearConflict(edit);
    expect(send(kept)).toBe('ack');
    // A form that saves the row as the store shows it, with a new title.
    const saved = store.update(DOC, { ...store.project(DOC)?.value, title: 'later' });
    const answer = send(saved);
    expect({ answer, status: server.value.status }).toEqual({
      answer: 'ack',
      status: 'closed by them',
    });
  });

  it('control: without the old conflict the same steps take the server row', () => {
    const store = seeded(5);
    const gone = store.emit({
      auditLabel: 'doc.delete',
      change: {},
      createdAt: 1,
      entityId: DOC,
      entityTable: 'local',
      expectedRevision: 5,
      id: 'delete-1' as never,
      op: 'delete',
    });
    store.applyServerResult(gone, ack(7));
    store.applyServerResult(store.update(DOC, { status: 'open', title: 'again' }), ack(1));
    const edit = store.update(DOC, { title: 'mine again' });
    store.applyServerResult(edit, {
      kind: 'conflict',
      serverRevision: 2,
      serverValue: { status: 'closed by them', title: 'again' },
    });
    store.adoptConflict(edit);
    expect(store.project(DOC)?.value.status).toBe('closed by them');
  });
});

describe('a change', () => {
  it('is kept as it was when update was called', () => {
    const store = seeded();
    const change = { tags: ['a'], title: 'first' };
    store.update(DOC, change);
    change.title = 'mutated';
    change.tags.push('b');
    expect(store.project(DOC)?.value).toMatchObject({ tags: ['a'], title: 'first' });
  });

  it('with undefined shows as in the synced tier', async () => {
    const store = seeded();
    const coordinator = createWritePathCoordinator<Doc, string>({
      entities: { local: 'id' },
      initial: store.log,
      persistence: { async write() {} },
      submit: { submit: () => new Promise(() => {}) },
      workspaceId: asWorkspaceId('7d1f3c2a-5b6e-4f80-9a1b-2c3d4e5f6a7b'),
    });
    const spec = {
      auditLabel: 'doc.edit',
      change: { status: undefined, title: 'x' },
      createdAt: 1,
      entityId: DOC,
      entityTable: 'local',
      expectedRevision: 5,
      id: 'w' as never,
      op: 'update' as const,
    };
    store.emit(spec);
    await coordinator.emit(spec);
    expect(store.project(DOC)).toEqual(coordinator.project('local', DOC));
  });
});

describe('listeners', () => {
  it('one that subscribes itself again is called once for a write', () => {
    const store = seeded();
    let calls = 0;
    let off = (): void => {};
    const listener = (): void => {
      calls += 1;
      if (calls > 50) return; // it would never end
      off();
      off = store.subscribe(listener);
    };
    off = store.subscribe(listener);
    store.update(DOC, { title: 'x' });
    expect(calls).toBe(1);
  });
});

describe('with the signals of @statebloom/view', () => {
  it('an effect that reads the row and the log', () => {
    const store = createLocalStore<Doc>({ signalFactory: signal });
    let runs = 0;
    const title = computed(() => store.project(DOC)?.value.title);
    const stop = effect(() => {
      runs += 1;
      title();
      store.log;
    });
    runs = 0;
    store.update(DOC, { title: 'x' });
    expect(title()).toBe('x');
    expect(runs).toBe(2); // the README: "once for each"
    stop();
  });

  it('an effect that throws leaves the write made, and update returns', () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    const store = createLocalStore<Doc>({ signalFactory: signal });
    let armed = false;
    effect(() => {
      store.project(DOC);
      if (armed) throw new Error('the effect failed');
    });
    let told = 0;
    store.subscribe(() => (told += 1));
    armed = true;
    let thrown: unknown;
    try {
      store.update(DOC, { title: 'x' });
    } catch (error) {
      thrown = error;
    }
    vi.restoreAllMocks();
    expect({ steps: store.log.intents.length, thrown, told }).toEqual({
      steps: 1,
      thrown: undefined,
      told: 1,
    });
  });
});
