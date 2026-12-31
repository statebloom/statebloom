// When `createSyncedStore` asks before the page unloads. `unload-guard.browser.test.ts` has the real dialog;
// here a fake worker holds each answer, so every moment of a write can be looked at.
import { asWorkspaceId } from '@statebloom/core';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import {
  createSyncedStore,
  type StoreHandle,
  type StoreOptions,
  type WorkerLike,
} from './client.js';
import type { StoreEvent, StoreRequest } from './protocol.js';

let page: EventTarget;

/** Whether the page would ask, were it to unload now. */
const asks = (): boolean => !page.dispatchEvent(new Event('beforeunload', { cancelable: true }));

let store: StoreHandle<string> | undefined;
let answer: (event: StoreEvent) => void;
let requests: StoreRequest[];

async function boot(options: Partial<StoreOptions> = {}): Promise<StoreHandle<string>> {
  requests = [];
  const worker: WorkerLike = {
    onerror: null,
    onmessage: null,
    postMessage(req: StoreRequest) {
      requests.push(req);
      if (req.kind === 'boot') {
        answer({ kind: 'ready', timing: { phases: {}, totalMs: 0 } });
      }
      if (req.kind === 'dispose') answer({ kind: 'closed' });
    },
    terminate() {},
  };
  answer = (event) => worker.onmessage?.({ data: event });
  store = await createSyncedStore<string>({
    userId: 'user-1',
    watchdog: { startTimer: () => () => {} },
    worker,
    workspaceId: asWorkspaceId('7d1f3c2a-5b6e-4f80-9a1b-2c3d4e5f6a7b'),
    ...options,
  });
  return store;
}

const write = (
  it: StoreHandle<string>,
  id = 'w-1',
  change: Record<string, unknown> = { title: 'typed' }
): Promise<unknown> =>
  it
    .emit({
      id,
      entityTable: 'notes',
      entityId: 'note-1',
      change,
      op: 'update',
      expectedRevision: 1,
      auditLabel: 'note.title.update',
      createdAt: 1,
    })
    .catch((error: unknown) => error);

function tellPending(pending: number): void {
  const asked = requests.find((req) => req.kind === 'subscribeSyncState');
  if (asked === undefined) throw new Error('nothing follows the sync state');
  answer({
    kind: 'syncState',
    subscriptionId: asked.subscriptionId,
    state: { conflicts: [], pending, rejects: [], retrying: [] },
  });
}

describe('asking before the page unloads', () => {
  beforeEach(() => {
    page = new EventTarget();
    vi.stubGlobal('addEventListener', page.addEventListener.bind(page));
    vi.stubGlobal('removeEventListener', page.removeEventListener.bind(page));
  });
  afterEach(async () => {
    await store?.dispose();
    store = undefined;
    vi.unstubAllGlobals();
  });

  it('asks from the call of emit until the server has answered', async () => {
    const opened = await boot();
    expect(asks()).toBe(false);
    void write(opened);
    expect(asks()).toBe(true); // the worker has not stored it yet
    tellPending(1);
    answer({ kind: 'emitted', intentId: 'w-1' });
    expect(asks()).toBe(true);
    tellPending(0);
    expect(asks()).toBe(false);
  });

  it('goes on after the application stops following the sync state', async () => {
    const opened = await boot();
    const stop = opened.subscribeSyncState(() => {});
    void write(opened);
    answer({ kind: 'emitted', intentId: 'w-1' });
    stop();
    tellPending(1);
    expect(asks()).toBe(true);
  });

  it('no longer asks when a listener of the application hears that nothing is pending', async () => {
    const opened = await boot();
    const asked: boolean[] = [];
    opened.subscribeSyncState(({ pending }) => {
      if (pending === 0) asked.push(asks()); // it leaves the page now
    });
    void write(opened);
    answer({ kind: 'emitted', intentId: 'w-1' });
    tellPending(1);
    expect(asks()).toBe(true);
    tellPending(0);
    expect(asked).toEqual([false]);
  });

  it('no longer asks once a one-shot read reports nothing pending', async () => {
    const opened = await boot();
    void write(opened);
    answer({ kind: 'emitted', intentId: 'w-1' });
    tellPending(1);
    const read = opened.syncState();
    const asked = requests.findLast((req) => req.kind === 'subscribeSyncState');
    if (asked === undefined) throw new Error('nothing was read');
    answer({
      kind: 'syncState',
      subscriptionId: asked.subscriptionId,
      state: { conflicts: [], pending: 0, rejects: [], retrying: [] },
    });
    await read;
    expect(asks()).toBe(false);
  });

  it('asks the worker for the sync state once, however many writes there are', async () => {
    const opened = await boot();
    for (const id of ['w-1', 'w-2', 'w-3']) void write(opened, id);
    expect(requests.filter((req) => req.kind === 'subscribeSyncState')).toHaveLength(1);
  });

  it('does not ask for a write the store did not take', async () => {
    const opened = await boot();
    void write(opened);
    answer({
      context: { failure: 'request', intentId: 'w-1', request: 'emit' },
      kind: 'error',
      message: '[store] the store core failed to handle a request',
    });
    expect(asks()).toBe(false);
  });

  /** A store whose worker has the write `w-1` and did not answer in time. */
  async function silent(): Promise<StoreHandle<string>> {
    let tick = (): void => {};
    const watchdog = {
      missThreshold: 1,
      startTimer: (run: () => void) => {
        tick = run;
        return () => {};
      },
    };
    const opened = await boot({ watchdog });
    const written = write(opened);
    tick();
    tick();
    expect(await written).toMatchObject({ failure: 'unresponsive' });
    return opened;
  }

  it('goes on asking when a worker that does not answer has the write', async () => {
    await silent();
    expect(asks()).toBe(true); // it may still be stored and sent
    answer({ kind: 'emitted', intentId: 'w-1' });
    expect(asks()).toBe(false);
  });

  it('goes on asking for that write when the page refuses the same id with another change', async () => {
    const opened = await silent();
    const refused = await write(opened, 'w-1', { at: new Date(0) });
    expect(refused).toMatchObject({ failure: 'not-stored' });
    const posted = requests.filter((req) => req.kind === 'emit');
    expect(posted).toHaveLength(1);
    expect(asks()).toBe(true);
    // The answer to the request that was posted still counts as one.
    answer({
      context: { failure: 'request', intentId: 'w-1', request: 'emit' },
      kind: 'error',
      message: '[store] the store core failed to handle a request',
      requestId: posted[0]?.requestId ?? '',
    });
    expect(asks()).toBe(false);
  });

  it('asks for each of two stores in one page', async () => {
    const first = await boot();
    void write(first);
    const second = await boot();
    void write(second);
    await first.dispose();
    expect(asks()).toBe(true);
  });

  it('does not ask once the store is destroyed', async () => {
    const opened = await boot();
    void write(opened);
    tellPending(1);
    await opened.dispose();
    expect(asks()).toBe(false);
  });

  it.each<[Partial<StoreOptions>, boolean]>([
    [{ warnBeforeUnload: false }, false],
    [{}, true],
  ])('with %o asks: %s', async (options, expected) => {
    const opened = await boot(options);
    void write(opened);
    expect(asks()).toBe(expected);
  });
});
