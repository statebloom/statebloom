import { PGlite } from '@electric-sql/pglite';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { asEntityId, asIntentId, asWorkspaceId, type WorkspaceId } from '@statebloom/core';
import type { Intent } from '@statebloom/boundaries';
import type { IntentSubmitPort } from './intent/coordinator.js';
import type { ServerResult } from './intent/machine.js';
import { openEngine, type PgliteEngine, type PgliteTransaction } from './engine.js';
import { bootCoordinator, wipeStore, type BootReport } from './intent/bindings.js';
import {
  countQuarantinedIntents,
  deleteQuarantinedIntents,
  readQuarantinedIntents,
} from './intent/quarantine.js';
import {
  createPgliteIntentPersistence,
  loadConflicts,
  loadIntents,
  loadRejects,
} from './intent/store.js';
import {
  bootSchema,
  buildTableBlocks,
  claimStoreOwner,
  discardStaleSchema,
  guardDdl,
  loadSchema,
  hashDdl,
  parseTableName,
  partitionSchemaDdl,
  splitSchemaBlocks,
  upgradeSchema,
  wipeSchema,
  type ClientSchema,
} from './schema-loader.js';
import { SchemaDowngradeError } from './schema-downgrade.js';
import { readSchemaVersion } from './store-meta.js';
import { StoreOwnerError, StoreWorkspaceError } from './store-owner.js';
import { scaledTimeout } from './test/timeout-scale.js';

const SCHEMA_SQL = `CREATE TABLE notes (
  id uuid PRIMARY KEY,
  title text,
  revision integer NOT NULL DEFAULT 0
);
`;
const ENTITIES = { notes: 'id' };
const schemaAt = (version: number, sql = SCHEMA_SQL) => ({ entities: ENTITIES, sql, version });
const WS = asWorkspaceId('7d1f3c2a-5b6e-4f80-9a1b-2c3d4e5f6a7b');
const INTENT_ID = 'c0a8012e-7f3d-4b21-9e55-0d6f2a4b8c91';

describe('upgradeSchema, the upgrade of a caller that boots without `schema`', () => {
  const OTHER_WS = asWorkspaceId('8e2f4d3b-6c7f-4a91-8b2c-3d4e5f6a7b8c');
  const id = (n: number) => asIntentId(`c0a8012e-7f3d-4b21-9e55-0d6f2a4b8c0${n}`);
  const NOTE = asEntityId('5e8a1b2c-3d4e-4f5a-8b6c-7d8e9f0a1b2c');

  /** A v1 store with a row of the log in every status. */
  async function seed(): Promise<PgliteEngine> {
    const engine = await openEngine({ dataDir: 'memory://' });
    await loadSchema(engine, schemaAt(1));
    const write = (n: number, status: Intent<unknown>['status'], serverRevision?: number) => ({
      id: id(n),
      entityTable: 'notes',
      entityId: NOTE,
      change: { title: `write ${n}` },
      expectedRevision: 3,
      auditLabel: 'note.title.update',
      status,
      ts: n,
      ...(serverRevision === undefined ? {} : { serverRevision }),
    });
    const persistence = createPgliteIntentPersistence(engine, WS, ENTITIES);
    await persistence.write([{ op: 'insert', intent: write(1, 'confirmed', 4) }]);
    await persistence.write([{ op: 'insert', intent: write(2, 'pending') }]);
    await persistence.write([{ op: 'insert', intent: write(3, 'queued') }]);
    await persistence.write([{ op: 'insert', intent: write(4, 'pending') }]);
    await persistence.write([
      {
        op: 'update',
        ids: [id(4)],
        set: { status: 'rejected', conflict: { revision: 7, value: { title: 'server title' } } },
      },
    ]);
    await persistence.write([{ op: 'insert', intent: write(5, 'rejected') }]);
    await persistence.write([{ op: 'insert', intent: write(6, 'superseded') }]);
    await createPgliteIntentPersistence(engine, OTHER_WS, ENTITIES).write([
      { op: 'insert', intent: write(7, 'queued') },
    ]);
    return engine;
  }
  const rows = async (engine: PgliteEngine) =>
    (await engine.query<Record<string, unknown>>('SELECT * FROM intents ORDER BY ts')).rows;

  it.each([
    { name: 'a version bump', schema: schemaAt(2) },
    {
      name: 'a changed DDL under the same version',
      schema: schemaAt(1, SCHEMA_SQL.replace('title text,', 'title text,\n  body text,')),
    },
  ])('keeps every row of the log as it was across $name', async ({ schema }) => {
    const engine = await seed();
    await engine.exec("INSERT INTO notes (id, title) VALUES (gen_random_uuid(), 'cached');");
    const kept = await rows(engine);

    const check = await upgradeSchema(engine, schema);

    expect(check).toMatchObject({ discarded: true, priorVersion: 1 });
    expect((await engine.query('SELECT id FROM notes')).rows).toEqual([]);
    expect(await rows(engine)).toEqual(kept);
    expect(await readSchemaVersion(engine)).toBe(schema.version);
    // The conflict still has both versions to choose from, and is not listed as a plain refusal.
    expect(await loadConflicts(engine, WS)).toMatchObject([
      {
        intentId: id(4),
        change: { title: 'write 4' },
        serverRevision: 7,
        serverValue: { title: 'server title' },
      },
    ]);
    expect((await loadRejects(engine, WS)).map((it) => it.intentId)).toEqual([id(5)]);
    expect((await loadIntents(engine, OTHER_WS)).map((it) => it.id)).toEqual([id(7)]);
    // Up to date now: a second call changes nothing.
    expect(await upgradeSchema(engine, schema)).toMatchObject({ discarded: false });
    expect(await rows(engine)).toEqual(kept);
    await engine.close();
  });

  it('loads a fresh store, and refuses one a newer version wrote', async () => {
    const engine = await openEngine({ dataDir: 'memory://' });
    expect(await upgradeSchema(engine, schemaAt(2))).toMatchObject({
      discarded: false,
      priorVersion: null,
    });
    expect(await readSchemaVersion(engine)).toBe(2);
    expect(await rows(engine)).toEqual([]);
    await expect(upgradeSchema(engine, schemaAt(1))).rejects.toBeInstanceOf(SchemaDowngradeError);
    await engine.close();
  });
});

describe('discardStaleSchema', () => {
  it('drops the tables of the schema and leaves the intent log', async () => {
    const engine = await openEngine({ dataDir: 'memory://' });
    await loadSchema(engine, schemaAt(1));
    await createPgliteIntentPersistence(engine, WS, ENTITIES).write([
      {
        op: 'insert',
        intent: {
          id: asIntentId(INTENT_ID),
          entityTable: 'notes',
          entityId: asEntityId('5e8a1b2c-3d4e-4f5a-8b6c-7d8e9f0a1b2c'),
          change: { title: 'typed offline, never sent' },
          expectedRevision: 3,
          auditLabel: 'note.title.update',
          status: 'queued',
          ts: 1,
        },
      },
    ]);

    const check = await discardStaleSchema(engine, schemaAt(2));

    expect(check).toEqual({ discarded: true, priorVersion: 1, reason: 'version' });
    const notes = await engine.query<{ gone: boolean }>(
      "SELECT to_regclass('notes') IS NULL AS gone"
    );
    expect(notes.rows).toEqual([{ gone: true }]);
    expect((await loadIntents(engine, WS)).map((it) => it.id)).toEqual([INTENT_ID]);
    await engine.close();
  });

  it('leaves a fresh DB and a same-version DB untouched', async () => {
    const engine = await openEngine({ dataDir: 'memory://' });
    expect(await readSchemaVersion(engine)).toBeNull();
    expect(await discardStaleSchema(engine, schemaAt(1))).toEqual({
      discarded: false,
      reason: null,
      priorVersion: null,
    });
    await loadSchema(engine, schemaAt(1));
    expect(await discardStaleSchema(engine, schemaAt(1))).toMatchObject({
      discarded: false,
      priorVersion: 1,
    });
    await engine.close();
  });
});

describe('bootCoordinator with a schema', () => {
  const NOTE_ID = asEntityId('5e8a1b2c-3d4e-4f5a-8b6c-7d8e9f0a1b2c');

  it('discards a stale schema and flushes the writes the log kept', async () => {
    const engine = await openEngine({ dataDir: 'memory://' });
    await loadSchema(engine, schemaAt(1));
    await createPgliteIntentPersistence(engine, WS, ENTITIES).write([
      {
        op: 'insert',
        intent: {
          id: asIntentId(INTENT_ID),
          entityTable: 'notes',
          entityId: NOTE_ID,
          change: { title: 'typed offline, never sent' },
          expectedRevision: 3,
          auditLabel: 'note.title.update',
          status: 'queued',
          ts: 1,
        },
      },
    ]);
    await engine.exec("INSERT INTO notes (id, title) VALUES (gen_random_uuid(), 'cached');");

    const submit = vi.fn(async (_intent: Intent<Partial<{ title: string }>>) => ({
      type: 'ack' as const,
      serverRevision: 4,
      rebaseSiblings: true,
    }));
    const coordinator = await bootCoordinator<{ title: string }, string>({
      userId: 'user-1',
      engine,
      schema: schemaAt(2),
      submit: { submit },
      workspaceId: WS,
    });

    expect(await readSchemaVersion(engine)).toBe(2);
    const notes = await engine.query<{ n: string }>('SELECT count(*)::text AS n FROM notes');
    expect(notes.rows[0]?.n).toBe('0');
    expect(coordinator.snapshot().intents.map((it) => it.id)).toEqual([INTENT_ID]);
    await vi.waitFor(() => expect(submit).toHaveBeenCalledTimes(1), {
      timeout: scaledTimeout(1000),
    });
    expect(submit.mock.calls[0]?.[0]).toMatchObject({ id: INTENT_ID, expectedRevision: 3 });
    await engine.close();
  });

  it('leaves a current schema and its cached rows alone', async () => {
    const engine = await openEngine({ dataDir: 'memory://' });
    const schema = schemaAt(1);
    await loadSchema(engine, schema);
    await engine.exec("INSERT INTO notes (id, title) VALUES (gen_random_uuid(), 'cached');");
    await bootCoordinator({
      userId: 'user-1',
      engine,
      schema,
      submit: { submit: async () => ({ type: 'ack', serverRevision: 1, rebaseSiblings: true }) },
      workspaceId: WS,
    });
    const notes = await engine.query<{ n: string }>('SELECT count(*)::text AS n FROM notes');
    expect(notes.rows[0]?.n).toBe('1');
    await engine.close();
  });
});

describe('bootCoordinator schema upgrade is one atomic unit', () => {
  const NOTE_ID = asEntityId('5e8a1b2c-3d4e-4f5a-8b6c-7d8e9f0a1b2c');
  const V2 = schemaAt(2);

  /**
   * `engine` as it behaves when the tab dies right after the first statement matching `re`: that
   * statement runs, then every later statement throws `tab closed`. A transaction the death
   * interrupts rolls back, as a killed tab's uncommitted transaction would.
   */
  function dyingAfter(engine: PgliteEngine, re: RegExp): PgliteEngine {
    let dead = false;
    const run = async <T>(sql: string, op: () => Promise<T>): Promise<T> => {
      if (dead) throw new Error('tab closed');
      const result = await op();
      if (re.test(sql)) dead = true;
      return result;
    };
    const wrapTx = (tx: PgliteTransaction): PgliteTransaction => ({
      copyFrom: (target, data) => run(`COPY ${target}`, () => tx.copyFrom(target, data)),
      exec: (sql) => run(sql, () => tx.exec(sql)),
      query<Row>(sql: string, params?: ReadonlyArray<unknown>) {
        return run(sql, () => tx.query<Row>(sql, params));
      },
    });
    return {
      close: () => engine.close(),
      exec: (sql) => run(sql, () => engine.exec(sql)),
      query<Row>(sql: string, params?: ReadonlyArray<unknown>) {
        return run(sql, () => engine.query<Row>(sql, params));
      },
      read<Row>(sql: string, params?: ReadonlyArray<unknown>) {
        return run(sql, () => engine.read<Row>(sql, params));
      },
      async transaction<T>(fn: (tx: PgliteTransaction) => Promise<T>) {
        if (dead) throw new Error('tab closed');
        return engine.transaction((tx) => fn(wrapTx(tx)));
      },
    };
  }

  /** A v1 database of `user-1` holding one queued intent and one cached note. */
  async function seed(): Promise<PgliteEngine> {
    const engine = await openEngine({ dataDir: 'memory://' });
    await loadSchema(engine, schemaAt(1));
    await claimStoreOwner(engine, 'user-1', WS);
    await createPgliteIntentPersistence(engine, WS, ENTITIES).write([
      {
        op: 'insert',
        intent: {
          id: asIntentId(INTENT_ID),
          entityTable: 'notes',
          entityId: NOTE_ID,
          change: { title: 'typed offline, never sent' },
          expectedRevision: 3,
          auditLabel: 'note.title.update',
          status: 'queued',
          ts: 1,
        },
      },
    ]);
    await engine.exec("INSERT INTO notes (id, title) VALUES (gen_random_uuid(), 'cached');");
    return engine;
  }

  /** Every `intents` row id, read directly, so no row is quarantined by the read. */
  async function storedIntentIds(engine: PgliteEngine): Promise<string[]> {
    const res = await engine.query<{ id: string }>(
      'SELECT id::text AS id FROM intents ORDER BY ts'
    );
    return res.rows.map((row) => row.id);
  }

  /** Boot with a server that never answers, so the boot's flush leaves the log as rehydrated. */
  function boot(engine: PgliteEngine, schema: ClientSchema, userId = 'user-1') {
    return bootCoordinator<{ title: string }, string>({
      userId,
      engine,
      schema,
      submit: { submit: () => new Promise(() => {}) },
      workspaceId: WS,
    });
  }

  async function noteCount(engine: PgliteEngine): Promise<string | undefined> {
    const res = await engine.query<{ n: string }>('SELECT count(*)::text AS n FROM notes');
    return res.rows[0]?.n;
  }

  it.each([
    { name: 'the drop', death: /DROP TABLE IF EXISTS "notes"/ },
    { name: 'the old stamp is gone', death: /DELETE FROM statebloom_meta/ },
    { name: 'the new stamp', death: /INSERT INTO statebloom_meta/ },
  ])('a boot that dies after $name leaves the previous schema, its rows and the log', async (t) => {
    const engine = await seed();
    await expect(boot(dyingAfter(engine, t.death), V2)).rejects.toThrow('tab closed');
    expect(await readSchemaVersion(engine)).toBe(1);
    expect(await noteCount(engine)).toBe('1');
    expect(await storedIntentIds(engine)).toEqual([INTENT_ID]);
    // The owner stamp is intact too: another user is still refused.
    await expect(boot(engine, V2, 'user-2')).rejects.toBeInstanceOf(StoreOwnerError);

    const coordinator = await boot(engine, V2);
    expect(coordinator.snapshot().intents.map((it) => it.id)).toEqual([INTENT_ID]);
    expect(await readSchemaVersion(engine)).toBe(2);
    await engine.close();
  });

  it('refuses a boot with an older schema version than the stored one, and changes nothing', async () => {
    const engine = await seed();
    await boot(engine, V2);
    await engine.exec("INSERT INTO notes (id, title) VALUES (gen_random_uuid(), 'cached');");

    const submit = vi.fn(() => new Promise<never>(() => {}));
    const error: unknown = await bootCoordinator<{ title: string }, string>({
      engine,
      schema: schemaAt(1),
      submit: { submit },
      userId: 'user-1',
      workspaceId: WS,
    }).catch((e) => e);
    expect(error).toBeInstanceOf(SchemaDowngradeError);
    expect((error as SchemaDowngradeError).failure).toBe('schema-downgrade');
    await expect(discardStaleSchema(engine, schemaAt(1))).rejects.toBeInstanceOf(
      SchemaDowngradeError
    );

    expect(submit).not.toHaveBeenCalled();
    expect(await readSchemaVersion(engine)).toBe(2);
    expect(await noteCount(engine)).toBe('1');
    expect(await storedIntentIds(engine)).toEqual([INTENT_ID]);
    const again = await boot(engine, V2);
    expect(again.snapshot().intents.map((it) => it.id)).toEqual([INTENT_ID]);
    expect(await noteCount(engine)).toBe('1');
    await engine.close();
  });

  it('a conflict keeps its conflict_snapshot across a schema-upgrade boot', async () => {
    const engine = await seed();
    await createPgliteIntentPersistence(engine, WS, ENTITIES).write([
      {
        op: 'update',
        ids: [asIntentId(INTENT_ID)],
        set: {
          status: 'rejected',
          serverRevision: 5,
          conflict: { revision: 7, value: { title: 'server title' } },
        },
      },
    ]);

    const log = (await boot(engine, V2)).snapshot();
    expect(log.conflicts).toEqual([
      {
        intentId: INTENT_ID,
        entityTable: 'notes',
        entityId: NOTE_ID,
        change: { title: 'typed offline, never sent' },
        expectedRevision: 3,
        serverRevision: 7,
        serverValue: { title: 'server title' },
      },
    ]);
    expect(log.rejects).toEqual([]);
    expect(log.intents.map((it) => [it.id, it.serverRevision])).toEqual([[INTENT_ID, 5]]);
    await engine.close();
  });

  it('boots a fresh database and leaves a warm one, its intents and cached rows alone', async () => {
    const engine = await openEngine({ dataDir: 'memory://' });
    const v1 = schemaAt(1);
    expect((await boot(engine, v1)).snapshot().intents).toEqual([]);
    expect(await readSchemaVersion(engine)).toBe(1);

    await createPgliteIntentPersistence(engine, WS, ENTITIES).write([
      {
        op: 'insert',
        intent: {
          id: asIntentId(INTENT_ID),
          entityTable: 'notes',
          entityId: NOTE_ID,
          change: { title: 'queued' },
          expectedRevision: 3,
          auditLabel: 'note.title.update',
          status: 'queued',
          ts: 1,
        },
      },
    ]);
    await engine.exec("INSERT INTO notes (id, title) VALUES (gen_random_uuid(), 'cached');");
    const coordinator = await boot(engine, v1);
    expect(coordinator.snapshot().intents.map((it) => it.id)).toEqual([INTENT_ID]);
    expect(await noteCount(engine)).toBe('1');
    expect(await readSchemaVersion(engine)).toBe(1);
    await engine.close();
  });

  it('refuses a store with an `intents` table the library did not create, and leaves it', async () => {
    const engine = await openEngine({ dataDir: 'memory://' });
    await engine.exec(`CREATE TABLE intents (id uuid PRIMARY KEY, payload jsonb);
      INSERT INTO intents VALUES ('${INTENT_ID}', '{}');`);

    await expect(boot(engine, V2)).rejects.toThrow('"intents" already exists');

    expect((await engine.query('SELECT * FROM intents')).rows).toEqual([
      { id: INTENT_ID, payload: {} },
    ]);
    expect(await readSchemaVersion(engine)).toBeNull();
    await engine.close();
  });
});

describe("bootCoordinator and the store's owner", () => {
  const NOTE_ID = asEntityId('5e8a1b2c-3d4e-4f5a-8b6c-7d8e9f0a1b2c');
  const V1 = schemaAt(1);

  /** `engine`, recording every statement it runs, transactions included. */
  function recording(engine: PgliteEngine, sql: string[]): PgliteEngine {
    const wrapTx = (tx: PgliteTransaction): PgliteTransaction => ({
      copyFrom: (target, data) => tx.copyFrom(target, data),
      exec: (text) => {
        sql.push(text);
        return tx.exec(text);
      },
      query<Row>(text: string, params?: ReadonlyArray<unknown>) {
        sql.push(text);
        return tx.query<Row>(text, params);
      },
    });
    return {
      close: () => engine.close(),
      exec: (text) => {
        sql.push(text);
        return engine.exec(text);
      },
      query<Row>(text: string, params?: ReadonlyArray<unknown>) {
        sql.push(text);
        return engine.query<Row>(text, params);
      },
      read<Row>(text: string, params?: ReadonlyArray<unknown>) {
        sql.push(text);
        return engine.read<Row>(text, params);
      },
      transaction: (fn) => engine.transaction((tx) => fn(wrapTx(tx))),
    };
  }

  async function queueIntent(engine: PgliteEngine): Promise<void> {
    await createPgliteIntentPersistence(engine, WS, ENTITIES).write([
      {
        op: 'insert',
        intent: {
          id: asIntentId(INTENT_ID),
          entityTable: 'notes',
          entityId: NOTE_ID,
          change: { title: 'written by user-1, never sent' },
          expectedRevision: 3,
          auditLabel: 'note.title.update',
          status: 'queued',
          ts: 1,
        },
      },
    ]);
  }

  function boot(
    engine: PgliteEngine,
    userId: string,
    options: { schema?: ClientSchema; submit?: () => Promise<never> } = {}
  ) {
    return bootCoordinator<{ title: string }, string>({
      engine,
      ...(options.schema === undefined ? { entities: ENTITIES } : { schema: options.schema }),
      submit: { submit: options.submit ?? (() => new Promise(() => {})) },
      userId,
      workspaceId: WS,
    });
  }

  async function intentIds(engine: PgliteEngine): Promise<string[]> {
    return (await loadIntents(engine, WS)).map((it) => it.id);
  }

  it('refuses another user before loading or flushing an intent, and deletes nothing', async () => {
    const engine = await openEngine({ dataDir: 'memory://' });
    await boot(engine, 'user-1', { schema: V1 });
    await queueIntent(engine);
    await engine.exec("INSERT INTO notes (id, title) VALUES (gen_random_uuid(), 'cached');");

    const sql: string[] = [];
    const submit = vi.fn(() => new Promise<never>(() => {}));
    await expect(
      boot(recording(engine, sql), 'user-2', { schema: V1, submit })
    ).rejects.toBeInstanceOf(StoreOwnerError);

    expect(sql.filter((text) => /FROM intents/.test(text))).toEqual([]);
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(submit).not.toHaveBeenCalled();
    expect(await intentIds(engine)).toEqual([INTENT_ID]);
    const notes = await engine.query<{ n: string }>('SELECT count(*)::text AS n FROM notes');
    expect(notes.rows[0]?.n).toBe('1');
    expect((await boot(engine, 'user-1', { schema: V1 })).snapshot().intents).toHaveLength(1);
    await engine.close();
  });

  it('the message names no user and the error is told apart by its failure, not its text', async () => {
    const engine = await openEngine({ dataDir: 'memory://' });
    await boot(engine, 'alice@example.test', { schema: V1 });
    const error: unknown = await boot(engine, 'bob@example.test', { schema: V1 }).catch((e) => e);
    expect(error).toBeInstanceOf(StoreOwnerError);
    expect((error as StoreOwnerError).failure).toBe('store-owner');
    expect((error as StoreOwnerError).message).not.toMatch(/alice|bob/);
    await engine.close();
  });

  it('a store with no owner stamp is adopted by the first user that boots it', async () => {
    const engine = await openEngine({ dataDir: 'memory://' });
    await loadSchema(engine, V1); // stamped by a build without the owner stamp
    await queueIntent(engine);

    const coordinator = await boot(engine, 'user-1', { schema: V1 });
    expect(coordinator.snapshot().intents.map((it) => it.id)).toEqual([INTENT_ID]);
    await expect(boot(engine, 'user-2', { schema: V1 })).rejects.toBeInstanceOf(StoreOwnerError);
    await engine.close();
  });

  it('without `schema`, checks the stamp the caller-loaded schema holds and adopts when absent', async () => {
    const loaded = await openEngine({ dataDir: 'memory://' });
    await loadSchema(loaded, V1);
    await queueIntent(loaded);
    expect((await boot(loaded, 'user-1')).snapshot().intents).toHaveLength(1);
    await expect(boot(loaded, 'user-2')).rejects.toBeInstanceOf(StoreOwnerError);
    await loaded.close();

    // A caller that loaded its tables by itself has no `statebloom_meta`: the boot creates it and
    // stamps, and creates the log.
    const bare = await openEngine({ dataDir: 'memory://' });
    await bare.exec(SCHEMA_SQL);
    await boot(bare, 'user-1');
    await expect(boot(bare, 'user-2')).rejects.toBeInstanceOf(StoreOwnerError);
    await bare.close();
  });

  it('a stale-schema discard keeps the owner stamp: a bumped version does not let another user in', async () => {
    const engine = await openEngine({ dataDir: 'memory://' });
    await boot(engine, 'user-1', { schema: V1 });
    await queueIntent(engine);

    const upgraded = await boot(engine, 'user-1', { schema: schemaAt(2) });
    expect(upgraded.snapshot().intents.map((it) => it.id)).toEqual([INTENT_ID]);
    await expect(boot(engine, 'user-2', { schema: schemaAt(3) })).rejects.toBeInstanceOf(
      StoreOwnerError
    );
    expect(await readSchemaVersion(engine)).toBe(2);
    expect(await intentIds(engine)).toEqual([INTENT_ID]);

    // `discardStaleSchema` on its own keeps it too.
    await discardStaleSchema(engine, schemaAt(4));
    await loadSchema(engine, schemaAt(4));
    await expect(boot(engine, 'user-2')).rejects.toBeInstanceOf(StoreOwnerError);
    await engine.close();
  });

  it("takeOver drops the other user's store in the boot transaction: nothing of theirs is loaded or sent", async () => {
    const engine = await openEngine({ dataDir: 'memory://' });
    await boot(engine, 'user-1', { schema: V1 });
    await queueIntent(engine);
    await engine.exec("INSERT INTO notes (id, title) VALUES (gen_random_uuid(), 'cached');");

    const submit = vi.fn(() => new Promise<never>(() => {}));
    const taken = await bootCoordinator<{ title: string }, string>({
      engine,
      schema: V1,
      submit: { submit },
      takeOver: true,
      userId: 'user-2',
      workspaceId: WS,
    });
    expect(taken.snapshot().intents).toEqual([]);
    expect(await intentIds(engine)).toEqual([]);
    const notes = await engine.query<{ n: string }>('SELECT count(*)::text AS n FROM notes');
    expect(notes.rows[0]?.n).toBe('0');
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(submit).not.toHaveBeenCalled();
    // The store is user-2's now; user-1 is refused, and a takeOver by the owner deletes nothing.
    await expect(boot(engine, 'user-1', { schema: V1 })).rejects.toBeInstanceOf(StoreOwnerError);
    await createPgliteIntentPersistence(engine, WS, ENTITIES).write([
      {
        op: 'insert',
        intent: {
          id: asIntentId(INTENT_ID),
          entityTable: 'notes',
          entityId: NOTE_ID,
          change: { title: 'written by user-2' },
          expectedRevision: 3,
          auditLabel: 'note.title.update',
          status: 'queued',
          ts: 1,
        },
      },
    ]);
    await bootCoordinator<{ title: string }, string>({
      engine,
      schema: V1,
      submit: { submit },
      takeOver: true,
      userId: 'user-2',
      workspaceId: WS,
    });
    expect(await intentIds(engine)).toEqual([INTENT_ID]);
    await expect(
      bootCoordinator({
        engine,
        entities: ENTITIES,
        submit: { submit },
        takeOver: true,
        userId: 'user-3',
        workspaceId: WS,
      })
    ).rejects.toThrow('takeOver needs the schema');
    await engine.close();
  });

  it("an interrupted takeOver leaves the other user's store, its owner and its writes as they were", async () => {
    const engine = await openEngine({ dataDir: 'memory://' });
    await boot(engine, 'user-1', { schema: V1 });
    await queueIntent(engine);
    let dead = false;
    const dying: PgliteEngine = {
      ...engine,
      transaction: (fn) =>
        engine.transaction((tx) =>
          fn({
            ...tx,
            async exec(sql) {
              if (dead) throw new Error('tab closed');
              await tx.exec(sql);
              if (/DROP TABLE statebloom_meta/.test(sql)) dead = true;
            },
          })
        ),
    };
    await expect(
      bootCoordinator<{ title: string }, string>({
        engine: dying,
        schema: V1,
        submit: { submit: () => new Promise(() => {}) },
        takeOver: true,
        userId: 'user-2',
        workspaceId: WS,
      })
    ).rejects.toThrow('tab closed');

    expect(await intentIds(engine)).toEqual([INTENT_ID]);
    await expect(boot(engine, 'user-2', { schema: V1 })).rejects.toBeInstanceOf(StoreOwnerError);
    await engine.close();
  });

  describe('with tables an earlier schema version defined', () => {
    /** V1 of the application: `SCHEMA_SQL` plus tables later versions retire. */
    const WITH_RETIRED: ClientSchema = {
      entities: ENTITIES,
      sql: `${SCHEMA_SQL}
CREATE TABLE drafts (
  id text PRIMARY KEY,
  body text
);

CREATE TABLE "Old ""Notes's" (
  id text PRIMARY KEY
);
`,
      version: 1,
    };
    const RETIRED = ['Old "Notes\'s', 'drafts'];

    async function tables(engine: PgliteEngine): Promise<string[]> {
      const res = await engine.query<{ name: string }>(
        'SELECT tablename::text AS name FROM pg_tables WHERE schemaname = current_schema()'
      );
      return res.rows.map((row) => row.name).toSorted();
    }

    function takeOver(engine: PgliteEngine, userId: string, version: number) {
      return bootCoordinator<{ title: string }, string>({
        engine,
        schema: schemaAt(version),
        submit: { submit: () => new Promise(() => {}) },
        takeOver: true,
        userId,
        workspaceId: WS,
      });
    }

    /** A store of `user-1` at V1 with a row in a table V2 no longer defines. */
    async function seed(): Promise<PgliteEngine> {
      const engine = await openEngine({ dataDir: 'memory://' });
      await boot(engine, 'user-1', { schema: WITH_RETIRED });
      await engine.exec("INSERT INTO drafts VALUES ('d1', 'private to user-1');");
      expect(await tables(engine)).toEqual(expect.arrayContaining(RETIRED));
      return engine;
    }

    /** `engine` as a build that recorded no table inventory left it. */
    async function forgetInventory(engine: PgliteEngine): Promise<void> {
      await engine.exec("DELETE FROM statebloom_meta WHERE key = 'schema_tables';");
    }

    it('takeOver by a newer version drops the tables that version retired', async () => {
      const engine = await seed();
      await takeOver(engine, 'user-2', 2);
      expect(await tables(engine)).toEqual(['intents', 'notes', 'statebloom_meta']);
      await engine.close();
    });

    it('takeOver drops tables retired several upgrades before it', async () => {
      const engine = await seed();
      await boot(engine, 'user-1', { schema: schemaAt(2) });
      await boot(engine, 'user-1', { schema: schemaAt(3) });
      // An upgrade by the same user deletes nothing the new schema does not define.
      const drafts = await engine.query<{ body: string }>('SELECT body FROM drafts');
      expect(drafts.rows).toEqual([{ body: 'private to user-1' }]);

      await takeOver(engine, 'user-2', 3);
      expect(await tables(engine)).toEqual(['intents', 'notes', 'statebloom_meta']);
      await engine.close();
    });

    it('takeOver leaves a table the application created itself, however often it runs', async () => {
      const engine = await seed();
      await engine.exec("CREATE TABLE app_own (id text); INSERT INTO app_own VALUES ('kept');");
      await takeOver(engine, 'user-2', 2);
      await takeOver(engine, 'user-3', 2);
      expect(await tables(engine)).toEqual(['app_own', 'intents', 'notes', 'statebloom_meta']);
      const own = await engine.query<{ id: string }>('SELECT id FROM app_own');
      expect(own.rows).toEqual([{ id: 'kept' }]);
      await engine.close();
    });

    it('refuses to take over a store without an inventory that holds an unknown table, and deletes nothing', async () => {
      for (const upgradeFirst of [false, true]) {
        const engine = await seed();
        await queueIntent(engine);
        await forgetInventory(engine);
        // An upgrade must not record an inventory that misses the tables it cannot attribute.
        if (upgradeFirst) {
          await boot(engine, 'user-1', { schema: schemaAt(2) });
        }
        const before = await tables(engine);

        await expect(takeOver(engine, 'user-2', 2)).rejects.toBeInstanceOf(StoreOwnerError);

        expect(await tables(engine)).toEqual(before);
        expect(await intentIds(engine)).toEqual([INTENT_ID]);
        const drafts = await engine.query<{ body: string }>('SELECT body FROM drafts');
        expect(drafts.rows).toEqual([{ body: 'private to user-1' }]);
        await expect(boot(engine, 'user-2', { schema: schemaAt(2) })).rejects.toBeInstanceOf(
          StoreOwnerError
        );
        await engine.close();
      }
    });

    it('takes over a store without an inventory when the schema accounts for every table', async () => {
      const engine = await openEngine({ dataDir: 'memory://' });
      await boot(engine, 'user-1', { schema: V1 });
      await queueIntent(engine);
      await forgetInventory(engine);
      await takeOver(engine, 'user-2', 1);
      expect(await intentIds(engine)).toEqual([]);
      await expect(boot(engine, 'user-1', { schema: V1 })).rejects.toBeInstanceOf(StoreOwnerError);
      await engine.close();
    });

    it('an interrupted takeOver keeps the retired tables and their inventory for the next one', async () => {
      const engine = await seed();
      const dying: PgliteEngine = {
        ...engine,
        transaction: (fn) =>
          engine.transaction(async (tx) => {
            await fn(tx);
            throw new Error('tab closed');
          }),
      };
      await expect(takeOver(dying, 'user-2', 2)).rejects.toThrow('tab closed');
      expect(await tables(engine)).toEqual(expect.arrayContaining(RETIRED));

      await takeOver(engine, 'user-2', 2);
      expect(await tables(engine)).toEqual(['intents', 'notes', 'statebloom_meta']);
      await engine.close();
    });

    it('a wipe drops retired tables, and keeps the owner when it cannot account for a table', async () => {
      const engine = await seed();
      await boot(engine, 'user-1', { schema: schemaAt(2) });
      await wipeSchema(engine, schemaAt(2));
      expect(await tables(engine)).toEqual([]);
      await wipeSchema(engine, schemaAt(2)); // nothing left: a no-op
      await engine.close();

      const legacy = await seed();
      await queueIntent(legacy);
      await forgetInventory(legacy);
      await wipeSchema(legacy, schemaAt(2));
      expect(await tables(legacy)).toEqual([...RETIRED, 'statebloom_meta'].toSorted());
      const next = { schema: schemaAt(2) };
      await expect(boot(legacy, 'user-2', next)).rejects.toBeInstanceOf(StoreOwnerError);
      expect((await boot(legacy, 'user-1', next)).snapshot().intents).toEqual([]);
      await legacy.close();
    });
  });

  it('two memory:// engines are two stores, each with its own owner', async () => {
    const first = await openEngine({ dataDir: 'memory://' });
    const second = await openEngine({ dataDir: 'memory://' });
    await boot(first, 'user-1', { schema: V1 });
    await boot(second, 'user-2', { schema: V1 });
    await first.close();
    await second.close();
  });
});

describe("bootCoordinator and the store's workspace", () => {
  const OTHER_WS = asWorkspaceId('22222222-2222-4222-8222-222222222222');
  const V1 = schemaAt(1);
  const REFUSED = { failure: 'store-workspace' };

  interface Boot {
    readonly schema?: ClientSchema | null;
    readonly submit?: () => Promise<never>;
    readonly takeOver?: true;
    readonly userId?: string;
  }
  /** Boots as `user-1` at V1, or without a schema for `schema: null`. */
  function boot(engine: PgliteEngine, workspaceId: WorkspaceId, options: Boot = {}) {
    const { schema = V1, submit = () => new Promise(() => {}), takeOver, userId } = options;
    return bootCoordinator<{ title: string }, string>({
      engine,
      ...(schema === null ? { entities: ENTITIES } : { schema }),
      submit: { submit },
      ...(takeOver && { takeOver }),
      userId: userId ?? 'user-1',
      workspaceId,
    });
  }

  /** Stores an unsent write of `WS` and a synced row. */
  async function fill(engine: PgliteEngine): Promise<void> {
    await createPgliteIntentPersistence(engine, WS, ENTITIES).write([
      {
        op: 'insert',
        intent: {
          id: asIntentId(INTENT_ID),
          entityTable: 'notes',
          entityId: asEntityId('5e8a1b2c-3d4e-4f5a-8b6c-7d8e9f0a1b2c'),
          change: { title: 'written in the first workspace, never sent' },
          expectedRevision: 3,
          auditLabel: 'note.title.update',
          status: 'queued',
          ts: 1,
        },
      },
    ]);
    await engine.exec("INSERT INTO notes (id, title) VALUES (gen_random_uuid(), 'cached');");
  }

  /** A store of `user-1` in `WS` with an unsent write and a synced row. */
  async function seed(): Promise<PgliteEngine> {
    const engine = await openEngine({ dataDir: 'memory://' });
    await boot(engine, WS);
    await fill(engine);
    return engine;
  }

  /** Every row the store holds, with the names of its tables. */
  async function contents(engine: PgliteEngine): Promise<unknown> {
    const { rows } = await engine.query<{ name: string }>(
      'SELECT tablename::text AS name FROM pg_tables WHERE schemaname = current_schema() ORDER BY 1'
    );
    const found: unknown[] = [];
    for (const { name } of rows) {
      const table = await engine.query(`SELECT t::text AS row FROM "${name}" AS t ORDER BY 1`);
      found.push([name, table.rows]);
    }
    return found;
  }
  const intentsOf = async (booted: ReturnType<typeof boot>) =>
    (await booted).snapshot().intents.map((it) => it.id);

  it.each([
    ['with a newer schema', { schema: schemaAt(2) }],
    ['without a schema', { schema: null }],
    ['with takeOver, which is for the store of another user', { takeOver: true }],
  ] as const)(
    'refuses a later boot of another workspace %s, and deletes, writes and sends nothing',
    async (_name, options) => {
      const engine = await seed();
      const before = await contents(engine);
      const submit = vi.fn(() => new Promise<never>(() => {}));
      await expect(boot(engine, OTHER_WS, { ...options, submit })).rejects.toMatchObject(REFUSED);

      await new Promise((resolve) => setTimeout(resolve, 0));
      expect(submit).not.toHaveBeenCalled();
      expect(await contents(engine)).toEqual(before);
      // Its own workspace still boots it, and sends the write that waited.
      expect(await intentsOf(boot(engine, WS, { submit }))).toEqual([INTENT_ID]);
      await vi.waitFor(() => expect(submit).toHaveBeenCalledTimes(1));
      await engine.close();
    }
  );

  it('the message names no workspace', async () => {
    const engine = await seed();
    const error: unknown = await boot(engine, OTHER_WS).catch((e) => e);
    expect(error).toBeInstanceOf(StoreWorkspaceError);
    expect((error as Error).message).toBe('[store] the local store belongs to another workspace');
    await engine.close();
  });

  it.each([
    [
      'a build that recorded the owner alone',
      "DELETE FROM statebloom_meta WHERE key = 'workspace_id'",
    ],
    [
      'a build that recorded neither',
      "DELETE FROM statebloom_meta WHERE key IN ('workspace_id', 'owner_user_id')",
    ],
  ])('a store of %s takes the workspace of its next boot', async (_name, forget) => {
    for (const schema of [V1, null]) {
      const engine = await seed();
      await engine.exec(forget);
      expect(await intentsOf(boot(engine, WS, { schema }))).toEqual([INTENT_ID]);
      await expect(boot(engine, OTHER_WS, { schema })).rejects.toMatchObject(REFUSED);
      await expect(boot(engine, WS, { schema, userId: 'user-2' })).rejects.toBeInstanceOf(
        StoreOwnerError
      );
      await engine.close();
    }
  });

  it('tells another user of the owner alone, also when the workspace differs too', async () => {
    const engine = await seed();
    await expect(boot(engine, OTHER_WS, { userId: 'user-2' })).rejects.toBeInstanceOf(
      StoreOwnerError
    );
    await engine.close();
  });

  it("a takeover of another user's store gives it the workspace of that boot", async () => {
    const engine = await seed();
    const taken = boot(engine, OTHER_WS, { takeOver: true, userId: 'user-2' });
    expect(await intentsOf(taken)).toEqual([]);
    await expect(boot(engine, WS, { userId: 'user-2' })).rejects.toMatchObject(REFUSED);
    expect(await intentsOf(boot(engine, OTHER_WS, { userId: 'user-2' }))).toEqual([]);
    await engine.close();
  });

  it('takes two spellings of one UUID for one workspace, and compares any other id as it is', async () => {
    const engine = await seed();
    for (const spelling of [WS.toUpperCase(), WS.replaceAll('-', ''), `{${WS}}`]) {
      expect(await intentsOf(boot(engine, asWorkspaceId(spelling)))).toEqual([INTENT_ID]);
    }
    await engine.close();

    const named = await openEngine({ dataDir: 'memory://' });
    await boot(named, asWorkspaceId('team-a'));
    await expect(boot(named, asWorkspaceId('Team-A'))).rejects.toMatchObject(REFUSED);
    await named.close();
  });

  it('a stale-schema discard keeps the workspace', async () => {
    const engine = await seed();
    await boot(engine, WS, { schema: schemaAt(2) });
    await discardStaleSchema(engine, schemaAt(3));
    await expect(boot(engine, OTHER_WS, { schema: schemaAt(3) })).rejects.toMatchObject(REFUSED);
    expect(await intentsOf(boot(engine, WS, { schema: schemaAt(3) }))).toEqual([INTENT_ID]);
    await engine.close();
  });

  it('a wipe lets another workspace in, unless it had to keep a table it cannot account for', async () => {
    const engine = await seed();
    await wipeStore({ coordinator: await boot(engine, WS), engine, schema: V1 });
    expect(await intentsOf(boot(engine, OTHER_WS))).toEqual([]);
    await expect(boot(engine, WS)).rejects.toMatchObject(REFUSED);
    await engine.close();

    const legacy = await seed();
    await legacy.exec(`CREATE TABLE drafts (body text);
      DELETE FROM statebloom_meta WHERE key = 'schema_tables';`);
    await wipeSchema(legacy, V1);
    await expect(boot(legacy, OTHER_WS)).rejects.toMatchObject(REFUSED);
    expect(await intentsOf(boot(legacy, WS))).toEqual([]);
    await legacy.close();
  });

  it('two memory:// engines are two stores, each with its own workspace', async () => {
    const first = await seed();
    const second = await openEngine({ dataDir: 'memory://' });
    expect(await intentsOf(boot(second, OTHER_WS))).toEqual([]);
    expect(await intentsOf(boot(first, WS))).toEqual([INTENT_ID]);
    await first.close();
    await second.close();
  });
});

describe('wipeStore', () => {
  const V1 = schemaAt(1);
  const NOTE_A = asEntityId('5e8a1b2c-3d4e-4f5a-8b6c-7d8e9f0a1b2c');
  const NOTE_B = asEntityId('6f9b2c3d-4e5f-4a6b-9c7d-8e9f0a1b2c3d');

  async function present(engine: PgliteEngine, table: string): Promise<boolean> {
    const res = await engine.query<{ present: boolean }>(
      'SELECT to_regclass($1) IS NOT NULL AS present',
      [table]
    );
    return res.rows[0]?.present === true;
  }

  function boot(engine: PgliteEngine, userId: string, submit: IntentSubmitPort<{ title: string }>) {
    return bootCoordinator<{ title: string }, string>({
      engine,
      schema: V1,
      submit,
      userId,
      workspaceId: WS,
    });
  }

  const offline: IntentSubmitPort<{ title: string }> = {
    submit: async () => {
      throw new Error('offline');
    },
  };

  it('deletes the tables, the intents and the owner stamp; the next boot, by anyone, starts empty', async () => {
    const engine = await openEngine({ dataDir: 'memory://' });
    const coordinator = await boot(engine, 'user-1', offline);
    await coordinator.emit({
      id: asIntentId(INTENT_ID),
      entityTable: 'notes',
      entityId: NOTE_A,
      change: { title: 'unsent at sign-out' },
      expectedRevision: 3,
      auditLabel: 'note.title.update',
      ts: 1,
    });
    await engine.exec("INSERT INTO notes (id, title) VALUES (gen_random_uuid(), 'cached');");

    await wipeStore({ coordinator, engine, schema: V1 });

    expect(coordinator.snapshot().intents).toEqual([]);
    for (const table of ['intents', 'notes', 'statebloom_meta']) {
      expect(await present(engine, table)).toBe(false);
    }
    // The same user coming back starts empty, and so would another user.
    expect((await boot(engine, 'user-1', offline)).snapshot().intents).toEqual([]);
    const notes = await engine.query<{ n: string }>('SELECT count(*)::text AS n FROM notes');
    expect(notes.rows[0]?.n).toBe('0');
    await wipeStore({
      coordinator: await boot(engine, 'user-1', offline),
      engine,
      schema: V1,
    });
    expect((await boot(engine, 'user-2', offline)).snapshot().intents).toEqual([]);
    await engine.close();
  });

  it('abandons a flush parked on a submit: nothing is sent or written after the wipe', async () => {
    const engine = await openEngine({ dataDir: 'memory://' });
    const { promise: answered, resolve: answer } =
      Promise.withResolvers<ServerResult<{ title: string }>>();
    const submit = vi.fn(() => answered);
    const coordinator = await boot(engine, 'user-1', { submit });
    for (const [id, entityId, ts] of [
      [INTENT_ID, NOTE_A, 1],
      ['d1b9023f-8a4e-4c32-af66-1e7a3b5c9da2', NOTE_B, 2],
    ] as const) {
      await coordinator.emit({
        id: asIntentId(id),
        entityTable: 'notes',
        entityId,
        change: { title: 'unsent at sign-out' },
        expectedRevision: 3,
        auditLabel: 'note.title.update',
        ts,
      });
    }
    const flushed = coordinator.flush();
    await vi.waitFor(() => expect(submit).toHaveBeenCalledTimes(1));

    await wipeStore({ coordinator, engine, schema: V1 });
    answer({ type: 'ack', serverRevision: 4, rebaseSiblings: true });
    await flushed;

    expect(submit).toHaveBeenCalledTimes(1); // the second write is never sent
    expect(coordinator.snapshot().intents).toEqual([]);
    expect(await present(engine, 'intents')).toBe(false); // no row written back
    await engine.close();
  });
});

describe('discardStaleSchema detects a DDL change under an unchanged version', () => {
  const CHANGED_SQL = SCHEMA_SQL.replace('title text,', 'title text,\n  body text,');

  it('drops the tables when only the DDL changed', async () => {
    const engine = await openEngine({ dataDir: 'memory://' });
    await loadSchema(engine, schemaAt(1));

    const check = await discardStaleSchema(engine, schemaAt(1, CHANGED_SQL));
    expect(check).toEqual({ discarded: true, reason: 'ddl-hash', priorVersion: 1 });
    await loadSchema(engine, schemaAt(1, CHANGED_SQL));
    const cols = await engine.query<{ column_name: string }>(
      "SELECT column_name FROM information_schema.columns WHERE table_name = 'notes'"
    );
    expect(cols.rows.map((r) => r.column_name)).toContain('body');
    await engine.close();
  });

  it('ignores a comment or whitespace change, and a database stamped without a hash', async () => {
    expect(hashDdl(`-- header\n${SCHEMA_SQL}`)).toBe(
      hashDdl(SCHEMA_SQL.replaceAll(/ {2}/g, '    '))
    );
    expect(hashDdl(CHANGED_SQL)).not.toBe(hashDdl(SCHEMA_SQL));

    const engine = await openEngine({ dataDir: 'memory://' });
    await loadSchema(engine, schemaAt(1));
    await engine.exec("DELETE FROM statebloom_meta WHERE key = 'ddl_hash';");
    expect(await discardStaleSchema(engine, schemaAt(1, CHANGED_SQL))).toMatchObject({
      discarded: false,
    });
    await engine.close();
  });
});

describe('the intent quarantine', () => {
  const NOTE_ID = asEntityId('5e8a1b2c-3d4e-4f5a-8b6c-7d8e9f0a1b2c');
  const PARKED_ID = 'd1b9023f-8a4e-4c32-af66-1e7a3b5c9da2';
  const V1 = schemaAt(1);
  const V2 = schemaAt(2);

  /**
   * A store of `user-1` written by the newer build: one queued intent and one row whose `status`
   * this build does not know.
   */
  async function seed(): Promise<PgliteEngine> {
    const engine = await openEngine({ dataDir: 'memory://' });
    await loadSchema(engine, V1);
    await claimStoreOwner(engine, 'user-1', WS);
    await createPgliteIntentPersistence(engine, WS, ENTITIES).write([
      {
        op: 'insert',
        intent: {
          id: asIntentId(INTENT_ID),
          entityTable: 'notes',
          entityId: NOTE_ID,
          change: { title: 'typed offline, never sent' },
          expectedRevision: 3,
          auditLabel: 'note.title.update',
          status: 'queued',
          ts: 1,
        },
      },
    ]);
    await engine.query(
      `INSERT INTO intents (id, entity_table, entity_id, workspace_id, change, expected_revision, audit_label, status, ts)
       VALUES ($1, 'notes', $2, $3, $4::jsonb, 3, 'note.title.update', 'parked', 2)`,
      [PARKED_ID, NOTE_ID, WS, JSON.stringify({ title: 'parked by the newer build' })]
    );
    return engine;
  }

  function boot(
    engine: PgliteEngine,
    schema: ClientSchema,
    options: { onBootReport?: (report: BootReport) => void; takeOver?: true; userId?: string } = {}
  ) {
    return bootCoordinator<{ title: string }, string>({
      engine,
      schema,
      submit: { submit: () => new Promise(() => {}) },
      userId: options.userId ?? 'user-1',
      workspaceId: WS,
      ...(options.onBootReport === undefined ? {} : { onBootReport: options.onBootReport }),
      ...(options.takeOver === undefined ? {} : { takeOver: options.takeOver }),
    });
  }

  it('a boot keeps the good intents, quarantines an unparseable row whole and reports it', async () => {
    const engine = await seed();
    const reports: BootReport[] = [];
    const coordinator = await boot(engine, V1, { onBootReport: (report) => reports.push(report) });

    expect(coordinator.snapshot().intents.map((it) => it.id)).toEqual([INTENT_ID]);
    expect(reports).toEqual([
      {
        quarantinedAtLoad: 1,
        revoked: [],
        schema: { discarded: false, priorVersion: 1, reason: null },
      },
    ]);
    const quarantined = await readQuarantinedIntents(engine);
    expect(quarantined).toEqual([
      {
        id: expect.any(Number),
        intent: {
          id: PARKED_ID,
          entity_table: 'notes',
          entity_id: NOTE_ID,
          workspace_id: WS,
          change: { title: 'parked by the newer build' },
          expected_revision: 3,
          audit_label: 'note.title.update',
          status: 'parked',
          server_revision: null,
          conflict_snapshot: null,
          ts: 2,
        },
        reason: 'status (invalid_value)',
        schemaVersion: 1,
        quarantinedAt: expect.any(Number),
      },
    ]);
    expect(await countQuarantinedIntents(engine)).toBe(1);

    await deleteQuarantinedIntents(engine, [quarantined[0]?.id ?? -1]);
    expect(await countQuarantinedIntents(engine)).toBe(0);
    await engine.close();
  });

  it('survives a later discard; a takeover and a wipe remove it', async () => {
    const engine = await seed();
    await boot(engine, V1);
    const reports: BootReport[] = [];
    await boot(engine, V2, { onBootReport: (report) => reports.push(report) });
    expect(reports).toEqual([
      {
        quarantinedAtLoad: 0,
        revoked: [],
        schema: { discarded: true, priorVersion: 1, reason: 'version' },
      },
    ]);
    expect(await countQuarantinedIntents(engine)).toBe(1);

    await boot(engine, V2, { takeOver: true, userId: 'user-2' });
    expect(await countQuarantinedIntents(engine)).toBe(0);
    await engine.close();

    const wiped = await seed();
    const coordinator = await boot(wiped, V1);
    expect(await countQuarantinedIntents(wiped)).toBe(1);
    await wipeStore({ coordinator, engine: wiped, schema: V1 });
    expect(await countQuarantinedIntents(wiped)).toBe(0);
    expect(await readQuarantinedIntents(wiped)).toEqual([]);
    await wiped.close();
  });
});

describe('schema-loader DDL shapes', () => {
  it('finds a quoted / upper-case table', () => {
    expect(parseTableName('CREATE TABLE "Tasks" (id text);')).toBe('Tasks');
    expect(parseTableName('CREATE TABLE Tasks (id text);')).toBe('tasks');
    expect(parseTableName('create table "a""b" (id text);')).toBe('a"b');
  });

  it('keeps a multi-line CREATE INDEX whole', () => {
    const sql = guardDdl('CREATE TABLE t (id text);\nCREATE INDEX t_idx\n  ON t (id);');
    const { boot, deferred } = partitionSchemaDdl(sql);
    expect(deferred.join('\n')).toContain('ON t (id)');
    expect(boot).not.toContain('ON t (id)');
    expect(buildTableBlocks(boot).has('t')).toBe(true);
    expect(splitSchemaBlocks(boot).length).toBe(1);
  });

  /** The tables and indexes of the application that a boot of `sql` leaves. */
  async function relations(sql: string): Promise<string[]> {
    const engine = await openEngine({ dataDir: 'memory://' });
    await loadSchema(engine, { entities: {}, sql, version: 1 });
    const { rows } = await engine.query<{ name: string }>(
      `SELECT relname::text AS name FROM pg_class
       WHERE relnamespace = 'public'::regnamespace AND relname ~ '^[ab](_|$)' ORDER BY relname`
    );
    await engine.close();
    return rows.map((row) => row.name).filter((name) => !name.endsWith('_pkey'));
  }

  const TABLE_A = 'CREATE TABLE a (id text PRIMARY KEY, name text);\n';

  it.each([
    [
      'the table after an index with a trailing comment',
      `CREATE INDEX a_name ON a (name); -- search\n\nCREATE TABLE b (id text PRIMARY KEY);`,
      ['a', 'a_name', 'b'],
    ],
    [
      'the index after one with a trailing comment',
      'CREATE INDEX a_name ON a (name); -- search\nCREATE INDEX a_id ON a (id);',
      ['a', 'a_id', 'a_name'],
    ],
    [
      'an index with comments between its lines',
      'CREATE INDEX a_name -- search\n  -- by name;\n  ON a (name);\nCREATE INDEX a_id ON a (id);',
      ['a', 'a_id', 'a_name'],
    ],
    [
      'an index with two hyphens in quotes',
      `CREATE INDEX a_name ON a (name) WHERE name <> '--';\nCREATE INDEX "a_--" ON a (id); -- "x\nCREATE INDEX a_id ON a (id);`,
      ['a', 'a_--', 'a_id', 'a_name'],
    ],
  ])('creates %s', async (_name, sql, expected) => {
    expect(await relations(TABLE_A + sql)).toEqual(expected);
  });

  it('drops a quoted-name table on a stale schema', async () => {
    const engine = await openEngine({ dataDir: 'memory://' });
    const v1 = { entities: {}, sql: 'CREATE TABLE "Tasks" (id text);\n', version: 1 };
    await loadSchema(engine, v1);
    await engine.exec(`INSERT INTO "Tasks" (id) VALUES ('x');`);
    await discardStaleSchema(engine, { ...v1, version: 2 });
    const res = await engine.query<{ n: string }>(
      "SELECT count(*)::text AS n FROM pg_tables WHERE tablename = 'Tasks'"
    );
    expect(res.rows[0]?.n).toBe('0');
  });
});

describe('the deferred indexes of a boot', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  const withIndexes = (count: number): ClientSchema => ({
    entities: {},
    sql: `CREATE TABLE t (id text PRIMARY KEY, n integer);
${Array.from({ length: count }, (_, i) => `CREATE INDEX "T ${i}" ON t (n);`).join('\n')}
`,
    version: 1,
  });
  const indexes = async (engine: PgliteEngine): Promise<number> => {
    const { rows } = await engine.query<{ n: number }>(
      "SELECT count(*)::int AS n FROM pg_indexes WHERE indexname LIKE 'T %'"
    );
    return rows[0]?.n ?? 0;
  };

  it('costs the same flushes for 20 as for one, on a new store and on one that has them', async () => {
    const flushesFor = async (count: number) => {
      const engine = await openEngine({ dataDir: 'memory://' });
      const flush = vi.spyOn(PGlite.prototype, 'syncToFs');
      await bootSchema(engine, withIndexes(count), 'user-1', WS);
      const fresh = flush.mock.calls.length;
      await bootSchema(engine, withIndexes(count), 'user-1', WS);
      const warm = flush.mock.calls.length - fresh;
      expect(await indexes(engine)).toBe(count);
      flush.mockRestore();
      await engine.close();
      return { fresh, warm };
    };
    const one = await flushesFor(1);
    expect(await flushesFor(20)).toEqual(one);
    expect(one.warm).toBe(2); // the schema's own transaction
  });

  it('are created by the next boot when one stopped before them, or one of them is missing', async () => {
    const engine = await openEngine({ dataDir: 'memory://' });
    let transactions = 0;
    const dying: PgliteEngine = {
      ...engine,
      exec: () => Promise.reject(new Error('tab closed')),
      transaction(fn) {
        transactions += 1;
        return transactions > 1 ? Promise.reject(new Error('tab closed')) : engine.transaction(fn);
      },
    };
    await expect(bootSchema(dying, withIndexes(3), 'user-1', WS)).rejects.toThrow('tab closed');
    expect(await readSchemaVersion(engine)).toBe(1);
    expect(await indexes(engine)).toBe(0);

    await bootSchema(engine, withIndexes(3), 'user-1', WS);
    expect(await indexes(engine)).toBe(3);
    await engine.exec('DROP INDEX "T 1";');
    await bootSchema(engine, withIndexes(3), 'user-1', WS);
    expect(await indexes(engine)).toBe(3);
    await engine.close();
  });
});
