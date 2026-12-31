// Throwaway probes of the page client (#692 review). A failing test is a finding.
import { asWorkspaceId } from '@statebloom/core';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { createSyncedStore, type WorkerLike } from './client.js';
import type { StoreEvent, StoreRequest } from './protocol.js';

let page: EventTarget;
const asks = (): boolean => !page.dispatchEvent(new Event('beforeunload', { cancelable: true }));
beforeEach(() => {
  page = new EventTarget();
  vi.stubGlobal('addEventListener', page.addEventListener.bind(page));
  vi.stubGlobal('removeEventListener', page.removeEventListener.bind(page));
});
afterEach(() => vi.unstubAllGlobals());

it('goes on asking for a write in a silent worker when the same id is emitted again and refused on the page', async () => {
  let tick = (): void => {};
  const requests: StoreRequest[] = [];
  const answer = (event: StoreEvent): void => void worker.onmessage?.({ data: event });
  const worker: WorkerLike = {
    onmessage: null,
    postMessage(req) {
      requests.push(structuredClone(req));
      if (req.kind === 'boot') answer({ kind: 'ready', timing: { phases: {}, totalMs: 0 } });
      if (req.kind === 'dispose') answer({ kind: 'closed' });
    },
    terminate() {},
  };
  const store = await createSyncedStore<string>({
    userId: 'u',
    watchdog: { missThreshold: 1, startTimer: (run) => ((tick = run), () => {}) },
    worker,
    workspaceId: asWorkspaceId('7d1f3c2a-5b6e-4f80-9a1b-2c3d4e5f6a7b'),
  });
  const emit = (change: Record<string, unknown>) =>
    store
      .emit({
        auditLabel: 'note.edit',
        change,
        createdAt: 1,
        entityId: 'n',
        entityTable: 'notes',
        expectedRevision: 1,
        id: 'w-1',
        op: 'update',
      })
      .then(
        () => 'stored',
        (error: { failure: string }) => error.failure
      );
  const first = emit({ title: 'x' });
  tick();
  tick();
  expect(await first).toBe('unresponsive');
  expect(asks()).toBe(true);
  expect(await emit({ at: new Date(0), title: 'x' })).toBe('not-stored');
  expect(requests.filter((it) => it.kind === 'emit')).toHaveLength(1); // still in the worker's queue
  expect(asks()).toBe(true);
  await store.dispose();
});
