// `op` says whether a write creates or updates its row, for the log, the `statebloom_intents` table, the HTTP port and
// the SQL overlay alike. The audit label says nothing about it.
import { describe, expect, it } from 'vitest';
import { asEntityId, asIntentId, asWorkspaceId } from '@statebloom/core';
import { createQueryBuilder } from '../client-db.js';
import { openEngine } from '../engine.js';
import { optimisticEntity } from '../projection/entity-overlay.js';
import {
  bootCoordinator,
  createHttpIntentSubmitPort,
  type MutationResponse,
  type MutationSender,
} from './bindings.js';

interface Note {
  title: string;
  workspace_id: string;
}

const WS = asWorkspaceId('22222222-2222-4222-8222-222222222222');
const NOTE = asEntityId('note-1');
const SCHEMA = {
  entities: { notes: 'id' },
  sql: `CREATE TABLE notes (
  id text PRIMARY KEY,
  workspace_id uuid NOT NULL,
  title text NOT NULL,
  revision integer NOT NULL,
  deleted_at timestamptz
);`,
};

async function setup(answer: (request: number) => Promise<MutationResponse> | MutationResponse) {
  const engine = await openEngine();
  const sent: Array<{ expected: unknown; method: string; path: string }> = [];
  const send: MutationSender = async ({ body, method, path }) => {
    sent.push({ expected: body['expected_revision'], method, path });
    return answer(sent.length);
  };
  const coordinator = await bootCoordinator<Note, 'notes'>({
    engine,
    schema: SCHEMA,
    submit: createHttpIntentSubmitPort<Note>({
      mutation: {
        createPath: () => '/notes',
        updatePath: (_ws, id) => `/notes/${id}`,
        readAck: (body) => ({
          rebaseSiblings: true,
          serverRevision: (body as { revision: number }).revision,
        }),
        readRevision: () => undefined,
        readConflict: () => undefined,
      },
      send,
      workspaceId: WS,
    }),
    workspaceId: WS,
  });
  const qb = createQueryBuilder<object>();
  const overlay = {
    baseTable: 'notes',
    passthroughTypes: {},
    scopeColumns: [{ name: 'workspace_id', pgType: 'uuid' as const }],
  };
  const query = qb
    .selectFrom(optimisticEntity(qb, overlay, ['title']).as('t'))
    .select(['title', 'optimistic'])
    .compile();
  return {
    coordinator,
    emit: (id: string, op: 'create' | 'update', auditLabel: string, title: string) =>
      coordinator.emit({
        auditLabel,
        change: op === 'create' ? { title, workspace_id: WS } : { title },
        entityId: NOTE,
        entityTable: 'notes',
        expectedRevision: op === 'create' ? 0 : 1,
        id: asIntentId(id),
        op,
        createdAt: 1,
      }),
    engine,
    sent,
    shown: async () => (await engine.query(query.sql, query.parameters)).rows,
    stored: async () =>
      (
        await engine.query(
          'SELECT id, op, expected_revision AS expects FROM statebloom_intents ORDER BY created_at'
        )
      ).rows,
  };
}

describe('the op of a write', () => {
  it('makes a create a POST and a row of its own, and an update neither, whatever their labels', async () => {
    const t = await setup((request) => ({ body: { revision: request }, status: 200 }));
    await t.emit('u', 'update', 'note.create', 'an edit of no row');
    expect(await t.shown()).toEqual([]);
    await t.coordinator.flush();
    expect(t.sent).toEqual([{ expected: 1, method: 'PATCH', path: `/notes/${NOTE}` }]);
    await t.engine.close();

    const c = await setup((request) => ({ body: { revision: request }, status: 201 }));
    await c.emit('c', 'create', 'note.edit', 'made here');
    expect(await c.shown()).toEqual([{ optimistic: true, title: 'made here' }]);
    await c.coordinator.flush();
    expect(c.sent).toEqual([{ expected: undefined, method: 'POST', path: '/notes' }]);
    await c.engine.close();
  });

  it('of a create behind an accepted create of the row becomes an update, stored and sent', async () => {
    const first = Promise.withResolvers<MutationResponse>();
    const onWire = Promise.withResolvers<void>();
    const t = await setup((request) => {
      if (request > 1) return { body: { revision: 4 }, status: 200 };
      onWire.resolve();
      return first.promise;
    });
    await t.emit('first', 'create', 'note.create', 'one');
    const flushing = t.coordinator.flush();
    await onWire.promise;
    await t.emit('second', 'create', 'note.create', 'two');
    first.resolve({ body: { revision: 3 }, status: 201 });
    await flushing;

    expect(await t.stored()).toEqual([
      { expects: 0, id: 'first', op: 'create' },
      { expects: 3, id: 'second', op: 'update' },
    ]);
    await t.coordinator.flush();
    expect(t.sent.map((it) => [it.method, it.expected])).toEqual([
      ['POST', undefined],
      ['PATCH', 3],
    ]);
    expect(await t.shown()).toEqual([{ optimistic: true, title: 'two' }]);
    await t.engine.close();
  });

  it('that contradicts the expected revision is refused before anything changes', async () => {
    const t = await setup(() => ({ body: null, status: 500 }));
    await expect(
      t.coordinator.emit({
        auditLabel: 'note.create',
        change: { title: 'x', workspace_id: WS },
        entityId: NOTE,
        entityTable: 'notes',
        expectedRevision: 1,
        id: asIntentId('x'),
        op: 'create',
        createdAt: 1,
      })
    ).rejects.toThrow('a create expects 0');
    expect(t.coordinator.snapshot().intents).toEqual([]);
    expect(await t.stored()).toEqual([]);
    await t.engine.close();
  });
});
