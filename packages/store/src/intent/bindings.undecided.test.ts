// An answer that leaves open whether the server applied the write: it is sent again under its id, so a
// server that remembers `intent_id` applies it once. A write listed as refused comes back as a new intent.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { asEntityId, asIntentId, asWorkspaceId } from '@statebloom/core';
import {
  createHttpIntentSubmitPort,
  type EntityMutationAdapter,
  type MutationResponse,
  type MutationSender,
} from './bindings.js';
import { createWritePathCoordinator } from './coordinator.js';
import { createLog } from './machine.js';

interface Task {
  title: string;
}

const WS = asWorkspaceId('22222222-2222-4222-8222-222222222222');
const TASK = asEntityId('task-1');
const WRITE = asIntentId('write-1');

const revisionOf = (body: unknown): number | undefined =>
  (body as { revision?: number } | null)?.revision;
const adapter: EntityMutationAdapter = {
  createPath: () => '/tasks',
  updatePath: (_ws, entityId) => `/tasks/${entityId}`,
  readRevision: revisionOf,
  readConflict: () => undefined,
};

/** A server that remembers each `intent_id` it applied. `answer` changes what the client hears of it. */
function server(answer: (response: MutationResponse, request: number) => MutationResponse) {
  const applied = new Map<unknown, MutationResponse>();
  const received: unknown[] = [];
  let revision = 1;
  const send: MutationSender = async ({ body }) => {
    const id = body['intent_id'];
    received.push(id);
    let response = applied.get(id);
    if (response === undefined) {
      revision += 1;
      response = { body: { revision }, status: 200 };
      applied.set(id, response);
    }
    return answer(response, received.length);
  };
  return { received, revision: () => revision, send };
}

function boot(send: MutationSender) {
  return createWritePathCoordinator<Task, string>({
    entities: { tasks: 'id' },
    initial: createLog<Task>({
      tasks: { [TASK]: { revision: 1, value: { title: 'base' } } },
    }),
    persistence: { write: async () => {} },
    submit: createHttpIntentSubmitPort<Task>({ mutation: adapter, send, workspaceId: WS }),
    workspaceId: WS,
  });
}

const EDIT = {
  auditLabel: 'task.title.update',
  change: { title: 'edited' },
  entityId: TASK,
  entityTable: 'tasks',
  op: 'update' as const,
  expectedRevision: 1,
  id: WRITE,
  createdAt: 1,
};

beforeEach(() => void vi.useFakeTimers());
afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe('a server that applies the write and does not say so', () => {
  it.each<[string, MutationResponse]>([
    ['answers 500', { body: { error: 'after the commit' }, status: 500 }],
    ['answers 520 through a proxy', { body: '<html></html>', status: 520 }],
    ['answers 200 with the page of a proxy', { body: '<html></html>', status: 200 }],
    ['answers 204', { body: null, status: 204 }],
  ])('%s: the write is sent again by its id and applied once', async (_how, lost) => {
    const logged = vi.spyOn(console, 'error').mockImplementation(() => {});
    const net = server((response, request) => (request === 1 ? lost : response));
    const c = boot(net.send);
    await c.emit(EDIT);
    await c.flush();

    expect(c.listRejects()).toEqual([]);
    expect(c.listRetrying().map((it) => it.intentId)).toEqual([WRITE]);
    expect(c.project('tasks', TASK)).toMatchObject({
      optimistic: true,
      value: { title: 'edited' },
    });

    await vi.advanceTimersByTimeAsync(2000);
    expect(net.received).toEqual([WRITE, WRITE]);
    expect(net.revision()).toBe(2);
    expect(c.snapshot().intents).toMatchObject([{ serverRevision: 2, status: 'confirmed' }]);
    expect(c.syncState()).toEqual({ conflicts: [], pending: 0, rejects: [], retrying: [] });
    // A 2xx that cannot be read is a mistake of the adapter or the server, so it is logged.
    expect(logged).toHaveBeenCalledTimes(lost.status < 300 ? 1 : 0);
  });

  it('a write that only ever gets 500 is listed as unanswered once the server decides others', async () => {
    const net = server((response) => response);
    const c = boot(async (request) =>
      request.path.endsWith(TASK) ? { body: {}, status: 500 } : net.send(request)
    );
    await c.emit(EDIT);
    // An attempt counts when the same flush gets another write accepted.
    for (const n of [1, 2, 3]) {
      await c.emit({
        ...EDIT,
        entityId: asEntityId(`other-${n}`),
        id: asIntentId(`other-${n}`),
        createdAt: n + 1,
      });
      await vi.advanceTimersByTimeAsync(2000);
      await c.flush();
    }
    expect(c.listRejects()).toMatchObject([{ intentId: WRITE, reason: 'unanswered' }]);
  });
});
