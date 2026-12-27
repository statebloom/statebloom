// `revokeWorkspace`: after it nothing of the workspace is left in the store or in memory, and until it
// commits everything is.
import { describe, expect, it, vi } from 'vitest';
import { asEntityId, asIntentId, asWorkspaceId } from '@statebloom/core';
import { openEngine, type PgliteEngine, type PgliteTransaction } from './engine.js';
import { revokeWorkspace, RevokeWorkspaceError, type EvictScopedTables } from './evict.js';
import { bootCoordinator } from './intent/bindings.js';
import type { IntentSubmitPort, WritePathCoordinator } from './intent/coordinator.js';
import type { ServerResult } from './intent/machine.js';
import { countQuarantinedIntents, moveLogRowsToQuarantine } from './intent/quarantine.js';
import type { ClientSchema } from './schema-loader.js';

interface Note {
  title: string;
}

const WS = asWorkspaceId('abcdef00-2222-4222-8222-222222222222');
const NOTE = '00000001-1111-4111-8111-111111111111';
const NOTE_2 = '00000002-1111-4111-8111-111111111111';

const CURRENT = `CREATE TABLE intents (
  id uuid PRIMARY KEY,
  entity_id uuid NOT NULL,
  workspace_id uuid NOT NULL,
  change jsonb NOT NULL,
  expected_revision integer NOT NULL,
  audit_label text NOT NULL,
  status text NOT NULL,
  server_revision integer,
  conflict_snapshot jsonb,
  ts bigint NOT NULL
);

CREATE TABLE notes (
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
`;
/** Defines a table the next version retires. */
const V1: ClientSchema = {
  sql: `${CURRENT}
CREATE TABLE tags (
  note_id uuid NOT NULL,
  label text NOT NULL
);
`,
  version: 1,
};
const V2: ClientSchema = { sql: CURRENT, version: 2 };
const SCOPED: EvictScopedTables = {
  Folders: 'workspace_id',
  notes: 'workspace_id',
  settings: null,
};

const never: IntentSubmitPort<Note>['submit'] = () => new Promise<never>(() => {});

const boot = (
  engine: PgliteEngine,
  schema: ClientSchema,
  submit: IntentSubmitPort<Note>['submit'] = never
) =>
  bootCoordinator<Note>({ engine, schema, submit: { submit }, userId: 'user-a', workspaceId: WS });

const write = (n: number, entityId = NOTE) => ({
  id: asIntentId(`b0000000-0000-4000-8000-00000000000${n}`),
  entityId: asEntityId(entityId),
  change: { title: 'secret' },
  expectedRevision: 1,
  auditLabel: 'note.title.update',
  ts: n,
});

/** A store at V2 that was at V1: a row in every table, one unsent and one quarantined write. */
async function seed(
  submit?: IntentSubmitPort<Note>['submit']
): Promise<{ coordinator: WritePathCoordinator<Note>; engine: PgliteEngine }> {
  const engine = await openEngine({ dataDir: 'memory://' });
  await boot(engine, V1);
  await engine.exec(`
    INSERT INTO notes VALUES ('${NOTE}', '${WS}', 'secret');
    INSERT INTO tags VALUES ('${NOTE}', 'secret');
  `);
  const coordinator = await boot(engine, V2, submit);
  await engine.exec(`
    INSERT INTO notes VALUES ('${NOTE}', '${WS}', 'secret');
    INSERT INTO "Folders" VALUES ('${NOTE_2}', '${WS}');
    INSERT INTO settings VALUES ('theme');
  `);
  await moveLogRowsToQuarantine(engine, []); // creates the table
  await engine.exec(`
    INSERT INTO statebloom_intent_quarantine (intent, reason, quarantined_at) VALUES ('{}', 'x', 1);
  `);
  await coordinator.emit(write(1));
  return { coordinator, engine };
}

async function count(engine: PgliteEngine, table: string): Promise<number | null> {
  const { rows } = await engine.query<{ there: boolean }>(
    'SELECT to_regclass($1) IS NOT NULL AS there',
    [`"${table}"`]
  );
  if (rows[0]?.there !== true) return null;
  const counted = await engine.query<{ n: number }>(`SELECT count(*)::int AS n FROM "${table}"`);
  return counted.rows[0]?.n ?? 0;
}

async function inventory(engine: PgliteEngine): Promise<unknown> {
  const { rows } = await engine.query<{ value: string }>(
    `SELECT value FROM statebloom_meta WHERE key = 'schema_tables'`
  );
  return rows[0] === undefined ? null : JSON.parse(rows[0].value);
}

/** Row counts; null for a table that does not exist. */
const contents = async (engine: PgliteEngine) => ({
  folders: await count(engine, 'Folders'),
  intents: await count(engine, 'intents'),
  notes: await count(engine, 'notes'),
  quarantined: await countQuarantinedIntents(engine),
  settings: await count(engine, 'settings'),
  tags: await count(engine, 'tags'),
});
const EVERYTHING = { folders: 1, intents: 1, notes: 1, quarantined: 1, settings: 1, tags: 1 };
const REVOKED = { folders: 0, intents: 0, notes: 0, quarantined: 0, settings: 1, tags: null };

const revoke = (
  engine: PgliteEngine,
  coordinator: WritePathCoordinator<Note>,
  options: { scopedTables?: EvictScopedTables; workspaceId?: string } = {}
) =>
  revokeWorkspace({
    coordinator,
    engine,
    schema: V2,
    scopedTables: options.scopedTables ?? SCOPED,
    workspaceId: asWorkspaceId(options.workspaceId ?? WS),
  });

describe('revokeWorkspace', () => {
  it('deletes the writes, the quarantine, the scoped rows and a retired table, in the store and in memory', async () => {
    const { coordinator, engine } = await seed();
    await coordinator.applySync(asEntityId(NOTE_2), { title: 'secret' }, 1);

    await revoke(engine, coordinator);

    expect(await contents(engine)).toEqual(REVOKED);
    expect(await inventory(engine)).toEqual(
      expect.not.arrayContaining([expect.stringMatching('tags')])
    );
    expect(await inventory(engine)).toHaveLength(4);
    expect(coordinator.snapshot()).toMatchObject({ conflicts: [], intents: [], rejects: [] });
    expect(coordinator.snapshot().base.size).toBe(0);
    expect((await boot(engine, V2)).snapshot().intents).toEqual([]);
    await revoke(engine, coordinator); // again: nothing left to delete, no error
    await engine.close();
  });

  it('is not what a teardown does: that keeps every row, the retired table included', async () => {
    const { coordinator, engine } = await seed();
    await coordinator.evictWorkspace(WS);
    expect(await contents(engine)).toEqual(EVERYTHING);
    expect(coordinator.snapshot().intents).toEqual([]);
    expect((await boot(engine, V2)).snapshot().intents).toHaveLength(1);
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

  it('names the tables that are not listed', async () => {
    const { coordinator, engine } = await seed();
    await expect(
      revoke(engine, coordinator, { scopedTables: { notes: 'workspace_id' } })
    ).rejects.toThrow(/Folders, settings/);
    await engine.close();
  });

  it('without an inventory, deletes all it knows, keeps an unknown table and rejects', async () => {
    const { coordinator, engine } = await seed();
    await engine.exec(`DELETE FROM statebloom_meta WHERE key = 'schema_tables'`);
    const refused = revoke(engine, coordinator);
    await expect(refused).rejects.toMatchObject({ failure: 'unknown-table' });
    await expect(refused).rejects.toThrow(/wipe\(\)/);
    expect(await contents(engine)).toEqual({ ...REVOKED, tags: 1 });
    expect(coordinator.snapshot().intents).toEqual([]);
    await engine.close();
  });

  it('a listed table that is not in the schema is known, and one the store never had is skipped', async () => {
    const { coordinator, engine } = await seed();
    await engine.exec(`
      DELETE FROM statebloom_meta WHERE key = 'schema_tables';
      DROP TABLE tags;
      CREATE TABLE drafts (workspace_id uuid NOT NULL);
      INSERT INTO drafts VALUES ('${WS}'), ('${NOTE}');
    `);
    await revoke(engine, coordinator, {
      scopedTables: { ...SCOPED, drafts: 'workspace_id', tags: 'workspace_id' },
    });
    expect(await contents(engine)).toEqual(REVOKED);
    expect(await count(engine, 'drafts')).toBe(1);
    await engine.close();
  });

  it('stopped at any statement, or before the commit, leaves everything', async () => {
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
            copyFrom: (target, data) => tx.copyFrom(target, data),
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
      expect(await inventory(engine)).toContain('tags');
      expect(coordinator.snapshot().intents).toHaveLength(1);
    }

    expect(stopAt).toBeGreaterThan(6); // it did stop at each of them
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
    expect(await count(engine, 'intents')).toBe(1);
    await engine.close();
  });

  it.each<[string, () => Promise<ServerResult<Note>>]>([
    ['an ack', async () => ({ type: 'ack', rebaseSiblings: true, serverRevision: 2 })],
    [
      'a conflict',
      async () => ({ type: 'conflict', currentRevision: 5, currentValue: { title: 'secret' } }),
    ],
    ['a retry', async () => ({ type: 'retry', retryAfterMs: 5 })],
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
    expect(coordinator.syncState()).toEqual({ pending: 0, rejects: [], retrying: [] });
    expect(coordinator.listConflicts()).toEqual([]);
    await engine.close();
  });
});
