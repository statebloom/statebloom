// `revokeWorkspace`: after it nothing of the workspace is left in the store or in memory, and until it
// commits everything is.
import { describe, expect, it, vi } from 'vitest';
import { asEntityId, asIntentId, asWorkspaceId } from '@statebloom/core';
import { openEngine, type PgliteEngine, type PgliteTransaction } from './engine.js';
import type { RevokeScopedTables } from './revoke-delete.js';
import { bootCoordinator } from './intent/bindings.js';
import type { IntentSubmitPort, WritePathCoordinator } from './intent/coordinator.js';
import type { ServerResult } from './intent/machine.js';
import { revokeWorkspace, RevokeWorkspaceError } from './revoke.js';
import type { ClientSchema } from './schema-loader.js';

interface Note {
  title: string;
}

const WS = asWorkspaceId('abcdef00-2222-4222-8222-222222222222');
const NOTE = '00000001-1111-4111-8111-111111111111';
const NOTE_2 = '00000002-1111-4111-8111-111111111111';

const SCHEMA: ClientSchema<'notes'> = {
  entities: { notes: 'id' },
  sql: `CREATE TABLE notes (
  id uuid PRIMARY KEY,
  workspace_id uuid NOT NULL,
  title text NOT NULL
);

CREATE TABLE "Folders" (
  id uuid PRIMARY KEY,
  workspace_id uuid NOT NULL
);

CREATE TABLE settings (
  name text PRIMARY KEY
);
`,
};
const SCOPED: RevokeScopedTables = {
  Folders: 'workspace_id',
  notes: 'workspace_id',
  settings: null,
};

const never: IntentSubmitPort<Note>['submit'] = () => new Promise<never>(() => {});

const write = (n: number, entityId = NOTE) => ({
  id: asIntentId(`b0000000-0000-4000-8000-00000000000${n}`),
  entityTable: 'notes' as const,
  entityId: asEntityId(entityId),
  change: { title: 'secret' },
  op: 'update' as const,
  expectedRevision: 1,
  auditLabel: 'note.title.update',
  createdAt: n,
});

/** A store with a row in every table and one unsent write. */
async function seed(
  submit = never
): Promise<{ coordinator: WritePathCoordinator<Note, 'notes'>; engine: PgliteEngine }> {
  const engine = await openEngine();
  const coordinator = await bootCoordinator<Note, 'notes'>({
    engine,
    schema: SCHEMA,
    submit: { submit },
    workspaceId: WS,
  });
  await engine.exec(`
    INSERT INTO notes VALUES ('${NOTE}', '${WS}', 'secret');
    INSERT INTO "Folders" VALUES ('${NOTE_2}', '${WS}');
    INSERT INTO settings VALUES ('theme');
  `);
  await coordinator.emit(write(1));
  return { coordinator, engine };
}

async function count(engine: PgliteEngine, table: string): Promise<number | undefined> {
  const { rows } = await engine.query<{ n: number }>(`SELECT count(*)::int AS n FROM "${table}"`);
  return rows[0]?.n;
}

const contents = async (engine: PgliteEngine) => ({
  folders: await count(engine, 'Folders'),
  intents: await count(engine, 'statebloom_intents'),
  notes: await count(engine, 'notes'),
  settings: await count(engine, 'settings'),
});
const EVERYTHING = { folders: 1, intents: 1, notes: 1, settings: 1 };
const REVOKED = { folders: 0, intents: 0, notes: 0, settings: 1 };

const revoke = (
  engine: PgliteEngine,
  coordinator: WritePathCoordinator<Note>,
  options: { scopedTables?: RevokeScopedTables; workspaceId?: string } = {}
) =>
  revokeWorkspace({
    coordinator,
    engine,
    schema: SCHEMA,
    scopedTables: options.scopedTables ?? SCOPED,
    workspaceId: asWorkspaceId(options.workspaceId ?? WS),
  });

describe('revokeWorkspace', () => {
  it('deletes the writes, the conflicts and the scoped rows, in the store and in memory', async () => {
    const { coordinator, engine } = await seed(async () => ({
      serverRevision: 5,
      serverValue: { title: 'secret' },
      kind: 'conflict',
    }));
    await coordinator.flush();
    await coordinator.emit(write(2, NOTE_2));
    await coordinator.applySync('notes', asEntityId(NOTE_2), { title: 'secret' }, 1);
    expect(coordinator.listConflicts()).toHaveLength(1);

    await revoke(engine, coordinator);

    expect(await contents(engine)).toEqual(REVOKED);
    expect(coordinator.snapshot()).toMatchObject({ conflicts: [], intents: [], rejects: [] });
    expect(coordinator.snapshot().base.size).toBe(0);
    await revoke(engine, coordinator); // again: nothing left to delete, no error
    await engine.close();
  });

  it.each([
    ['upper case', WS.toUpperCase()],
    ['no hyphens', WS.replaceAll('-', '')],
    ['braces', `{${WS}}`],
  ])('takes the workspace id in %s', async (_, workspaceId) => {
    const { coordinator, engine } = await seed();
    await revoke(engine, coordinator, { workspaceId });
    expect(await contents(engine)).toEqual(REVOKED);
    expect(coordinator.snapshot().intents).toEqual([]);
    await engine.close();
  });

  it.each([
    ['another workspace', 'other-workspace', { workspaceId: NOTE }],
    [
      'a table of the schema that is not listed',
      'unlisted-table',
      { scopedTables: { notes: 'workspace_id', settings: null } },
    ],
  ])('refuses %s and deletes nothing', async (_, failure, options) => {
    const { coordinator, engine } = await seed();
    const refused = revoke(engine, coordinator, options);
    await expect(refused).rejects.toBeInstanceOf(RevokeWorkspaceError);
    await expect(refused).rejects.toMatchObject({ failure });
    expect(await contents(engine)).toEqual(EVERYTHING);
    expect(coordinator.snapshot().intents).toHaveLength(1);
    await engine.close();
  });

  it('sees that a second table in one block of the schema is not listed', async () => {
    const { coordinator, engine } = await seed();
    const sql = SCHEMA.sql.replace('\n);\n', '\n);\nCREATE TABLE drafts (workspace_id uuid);\n');
    await expect(
      revokeWorkspace({
        coordinator,
        engine,
        schema: { ...SCHEMA, sql },
        scopedTables: SCOPED,
        workspaceId: WS,
      })
    ).rejects.toMatchObject({
      failure: 'unlisted-table',
      message: expect.stringContaining('drafts'),
    });
    expect(await contents(engine)).toEqual(EVERYTHING);
    await engine.close();
  });

  it('keeps the rows of a table that is not scoped to the workspace, in memory too', async () => {
    const { coordinator, engine } = await seed();
    await coordinator.applySync('notes', asEntityId(NOTE), { title: 'shared' }, 3);
    await revoke(engine, coordinator, { scopedTables: { ...SCOPED, notes: null } });
    expect(await contents(engine)).toEqual({ ...REVOKED, notes: 1 });
    expect(coordinator.snapshot().intents).toEqual([]);
    expect(coordinator.project('notes', asEntityId(NOTE))).toMatchObject({ revision: 3 });
    await engine.close();
  });

  it('names the tables that are not listed', async () => {
    const { coordinator, engine } = await seed();
    await expect(
      revoke(engine, coordinator, { scopedTables: { notes: 'workspace_id' } })
    ).rejects.toThrow(/Folders, settings/);
    await engine.close();
  });

  it('rejects a map with a column the store lacks, and deletes nothing', async () => {
    const { coordinator, engine } = await seed();
    await expect(
      revoke(engine, coordinator, { scopedTables: { ...SCOPED, notes: 'workspace' } })
    ).rejects.toThrow(/does not exist/);
    expect(await contents(engine)).toEqual(EVERYTHING);
    expect(coordinator.snapshot().intents).toHaveLength(1);
    await engine.close();
  });

  it('failed at any statement, or before the commit, leaves everything', async () => {
    const { coordinator, engine } = await seed();
    let statements = 0;
    let stopAt = Infinity;
    const step = (): void => {
      statements += 1;
      if (statements === stopAt) throw new Error('stopped');
    };
    const failing: PgliteEngine = {
      ...engine,
      transaction: (fn) =>
        engine.transaction(async (tx) => {
          const counted: PgliteTransaction = {
            exec: async (sql) => {
              step();
              await tx.exec(sql);
            },
            query: async (sql, params) => {
              step();
              return tx.query(sql, params);
            },
          };
          const result = await fn(counted);
          step(); // everything has run, nothing is committed
          return result;
        }),
    };

    for (stopAt = 1; ; stopAt += 1) {
      statements = 0;
      const outcome = await revoke(failing, coordinator).then(
        () => 'revoked',
        (error: Error) => error.message
      );
      if (outcome === 'revoked') break;
      expect(outcome).toBe('stopped');
      expect(await contents(engine)).toEqual(EVERYTHING);
      expect(coordinator.snapshot().intents).toHaveLength(1);
    }

    expect(stopAt).toBeGreaterThan(4); // it did stop at each of them
    expect(await contents(engine)).toEqual(REVOKED);
    expect(coordinator.snapshot().intents).toEqual([]);
    await engine.close();
  });

  it('leaves no write that was being stored, before it or during it', async () => {
    const { coordinator, engine } = await seed();
    const before = coordinator.emit(write(2));
    const revoked = revoke(engine, coordinator);
    const during = coordinator.emit(write(3));
    await Promise.all([before, revoked, during]);
    expect(await contents(engine)).toEqual(REVOKED);
    expect(coordinator.snapshot().intents).toEqual([]);
    // The coordinator still serves: access can be granted again.
    await coordinator.emit(write(4));
    expect(await count(engine, 'statebloom_intents')).toBe(1);
    await engine.close();
  });

  it.each<[string, () => Promise<ServerResult<Note>>]>([
    ['an ack', async () => ({ kind: 'ack', rebaseSiblings: true, serverRevision: 2 })],
    [
      'a conflict',
      async () => ({ kind: 'conflict', serverRevision: 5, serverValue: { title: 'secret' } }),
    ],
    ['a retry', async () => ({ kind: 'retry', retryAfterMs: 5 })],
    ['a failed submit', () => Promise.reject(new Error('offline'))],
  ])('a write on the wire leaves nothing when it ends in %s', async (_, end) => {
    const { promise: held, resolve: release } = Promise.withResolvers<void>();
    const submit = vi.fn(() => held.then(end));
    const { coordinator, engine } = await seed(submit);
    await coordinator.emit(write(2, NOTE_2));
    const flushed = coordinator.flush();
    await vi.waitFor(() => expect(submit).toHaveBeenCalled());

    await revoke(engine, coordinator);
    release();
    await flushed;

    expect(submit).toHaveBeenCalledTimes(1); // the second write is never sent
    expect(await contents(engine)).toEqual(REVOKED);
    expect(coordinator.syncState()).toEqual({
      conflicts: [],
      pending: 0,
      rejects: [],
      retrying: [],
    });
    expect(coordinator.listConflicts()).toEqual([]);
    await engine.close();
  });
});
