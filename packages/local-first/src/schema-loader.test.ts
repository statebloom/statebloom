import { describe, expect, it, vi } from 'vitest';
import { asEntityId, asIntentId, asWorkspaceId } from '@statebloom/core';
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
  buildTableBlocks,
  claimStoreOwner,
  discardStaleSchema,
  guardDdl,
  loadSchema,
  hashDdl,
  parseTableName,
  partitionSchemaDdl,
  readSchemaVersion,
  splitSchemaBlocks,
  upgradeSchema,
  wipeSchema,
} from './schema-loader.js';
import { SchemaDowngradeError } from './schema-downgrade.js';
import { StoreOwnerError } from './store-owner.js';
import { scaledTimeout } from './test/timeout-scale.js';

const SCHEMA_SQL = `CREATE TABLE intents (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  entity_id uuid NOT NULL,
  workspace_id uuid NOT NULL,
  change jsonb NOT NULL,
  expected_revision integer NOT NULL,
  audit_label text NOT NULL,
  status text NOT NULL CHECK (status IN ('queued', 'pending', 'confirmed', 'rejected', 'superseded', 'abandoned')),
  server_revision integer,
  conflict_snapshot jsonb,
  ts bigint NOT NULL
);

CREATE TABLE notes (
  id uuid PRIMARY KEY,
  title text,
  revision integer NOT NULL DEFAULT 0
);
`;
const WS = asWorkspaceId('7d1f3c2a-5b6e-4f80-9a1b-2c3d4e5f6a7b');
const INTENT_ID = 'c0a8012e-7f3d-4b21-9e55-0d6f2a4b8c91';

describe('upgradeSchema, the upgrade of a caller that boots without `schema`', () => {
  const OTHER_WS = asWorkspaceId('8e2f4d3b-6c7f-4a91-8b2c-3d4e5f6a7b8c');
  const id = (n: number) => asIntentId(`c0a8012e-7f3d-4b21-9e55-0d6f2a4b8c0${n}`);
  const NOTE = asEntityId('5e8a1b2c-3d4e-4f5a-8b6c-7d8e9f0a1b2c');

  /** A v1 store with a row of every kind an upgrade keeps, and one it drops. */
  async function seed(): Promise<PgliteEngine> {
    const engine = await openEngine({ dataDir: 'memory://' });
    await loadSchema(engine, { sql: SCHEMA_SQL, version: 1 });
    const write = (n: number, status: Intent<unknown>['status'], serverRevision?: number) => ({
      id: id(n),
      entityId: NOTE,
      change: { title: `write ${n}` },
      expectedRevision: 3,
      auditLabel: 'note.title.update',
      status,
      ts: n,
      ...(serverRevision === undefined ? {} : { serverRevision }),
    });
    const persistence = createPgliteIntentPersistence(engine, WS);
    await persistence.insert(write(1, 'confirmed', 4));
    await persistence.insert(write(2, 'pending'));
    await persistence.insert(write(3, 'queued'));
    await persistence.insert(write(4, 'pending'));
    await persistence.update(id(4), 'rejected', undefined, {
      revision: 7,
      value: { title: 'server title' },
    });
    await persistence.insert(write(5, 'rejected'));
    await persistence.insert(write(6, 'superseded'));
    await createPgliteIntentPersistence(engine, OTHER_WS).insert(write(7, 'queued'));
    return engine;
  }
  const rows = async (engine: PgliteEngine) =>
    (await engine.query<Record<string, unknown>>('SELECT * FROM intents ORDER BY ts')).rows;

  it.each([
    { name: 'a version bump', schema: { sql: SCHEMA_SQL, version: 2 } },
    {
      name: 'a changed DDL under the same version',
      schema: { sql: SCHEMA_SQL.replace('title text,', 'title text,\n  body text,'), version: 1 },
    },
  ])('keeps every row of the log as it was across $name', async ({ schema }) => {
    const engine = await seed();
    const kept = (await rows(engine)).filter((row) => row['status'] !== 'superseded');

    const check = await upgradeSchema(engine, schema);

    expect(check).toMatchObject({ discarded: true, priorVersion: 1, intentCount: 6 });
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

  it('that cannot write a row back leaves the previous schema and the whole log', async () => {
    const engine = await seed();
    const before = await rows(engine);
    const tightened = SCHEMA_SQL.replace(
      'audit_label text NOT NULL,',
      "audit_label text NOT NULL CHECK (audit_label <> 'note.title.update'),"
    );
    await expect(upgradeSchema(engine, { sql: tightened, version: 2 })).rejects.toThrow();
    expect(await rows(engine)).toEqual(before);
    expect(await readSchemaVersion(engine)).toBe(1);
    await engine.close();
  });

  it('loads a fresh store, and refuses one a newer version wrote', async () => {
    const engine = await openEngine({ dataDir: 'memory://' });
    expect(await upgradeSchema(engine, { sql: SCHEMA_SQL, version: 2 })).toMatchObject({
      discarded: false,
      priorVersion: null,
    });
    expect(await readSchemaVersion(engine)).toBe(2);
    expect(await rows(engine)).toEqual([]);
    await expect(upgradeSchema(engine, { sql: SCHEMA_SQL, version: 1 })).rejects.toBeInstanceOf(
      SchemaDowngradeError
    );
    await engine.close();
  });
});

describe('discardStaleSchema keeps the unsent intent log', () => {
  it('returns the queued intents and their count', async () => {
    const engine = await openEngine({ dataDir: 'memory://' });
    await loadSchema(engine, { sql: SCHEMA_SQL, version: 1 });
    await createPgliteIntentPersistence(engine, WS).insert({
      id: asIntentId(INTENT_ID),
      entityId: asEntityId('5e8a1b2c-3d4e-4f5a-8b6c-7d8e9f0a1b2c'),
      change: { title: 'typed offline, never sent' },
      expectedRevision: 3,
      auditLabel: 'note.title.update',
      status: 'queued',
      ts: 1,
    });

    const check = await discardStaleSchema(engine, { sql: SCHEMA_SQL, version: 2 });
    expect(check).toMatchObject({ discarded: true, priorVersion: 1, intentCount: 1 });
    expect(check.preservedIntents.map((it) => it.id)).toEqual([INTENT_ID]);
    await engine.close();
  });

  it('does not preserve superseded or abandoned rows: they are dropped with the table', async () => {
    const engine = await openEngine({ dataDir: 'memory://' });
    await loadSchema(engine, { sql: SCHEMA_SQL, version: 1 });
    const persistence = createPgliteIntentPersistence(engine, WS);
    const note = asEntityId('5e8a1b2c-3d4e-4f5a-8b6c-7d8e9f0a1b2c');
    const write = (id: string, status: Intent<unknown>['status'], ts: number) => ({
      id: asIntentId(id),
      entityId: note,
      change: { title: status },
      expectedRevision: 3,
      auditLabel: 'note.title.update',
      status,
      ts,
    });
    await persistence.insert(write('d1e2f3a4-0000-4000-8000-000000000001', 'superseded', 1));
    await persistence.insert(write('d1e2f3a4-0000-4000-8000-000000000002', 'abandoned', 2));
    await persistence.insert(write(INTENT_ID, 'queued', 3));

    const check = await discardStaleSchema(engine, { sql: SCHEMA_SQL, version: 2 });

    expect(check).toMatchObject({ discarded: true, intentCount: 1, quarantined: 0 });
    expect(check.preservedIntents.map((it) => it.id)).toEqual([INTENT_ID]);
    await engine.close();
  });

  it('leaves a fresh DB and a same-version DB untouched', async () => {
    const engine = await openEngine({ dataDir: 'memory://' });
    expect(await discardStaleSchema(engine, { sql: SCHEMA_SQL, version: 1 })).toEqual({
      discarded: false,
      reason: null,
      priorVersion: null,
      intentCount: 0,
      preservedIntents: [],
      quarantined: 0,
    });
    await loadSchema(engine, { sql: SCHEMA_SQL, version: 1 });
    expect(await discardStaleSchema(engine, { sql: SCHEMA_SQL, version: 1 })).toMatchObject({
      discarded: false,
      priorVersion: 1,
    });
    await engine.close();
  });
});

describe('bootCoordinator with a schema', () => {
  const NOTE_ID = asEntityId('5e8a1b2c-3d4e-4f5a-8b6c-7d8e9f0a1b2c');

  it('discards a stale schema, replays the preserved intents and flushes them', async () => {
    const engine = await openEngine({ dataDir: 'memory://' });
    await loadSchema(engine, { sql: SCHEMA_SQL, version: 1 });
    await createPgliteIntentPersistence(engine, WS).insert({
      id: asIntentId(INTENT_ID),
      entityId: NOTE_ID,
      change: { title: 'typed offline, never sent' },
      expectedRevision: 3,
      auditLabel: 'note.title.update',
      status: 'queued',
      ts: 1,
    });
    await engine.exec("INSERT INTO notes (id, title) VALUES (gen_random_uuid(), 'cached');");

    const submit = vi.fn(async (_intent: Intent<Partial<{ title: string }>>) => ({
      type: 'ack' as const,
      serverRevision: 4,
      rebaseSiblings: true,
    }));
    const coordinator = await bootCoordinator<{ title: string }>({
      userId: 'user-1',
      engine,
      schema: { sql: SCHEMA_SQL, version: 2 },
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
    const schema = { sql: SCHEMA_SQL, version: 1 };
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
  const PARKED_ID = 'd1b9023f-8a4e-4c32-af66-1e7a3b5c9da2';
  const V2 = { sql: SCHEMA_SQL, version: 2 };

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
      async transaction<T>(fn: (tx: PgliteTransaction) => Promise<T>) {
        if (dead) throw new Error('tab closed');
        return engine.transaction((tx) => fn(wrapTx(tx)));
      },
    };
  }

  /**
   * A v1 database of `user-1` holding one queued intent and one cached note. With `unparseable`,
   * the log also holds a row whose `status` this build does not know, which an upgrade quarantines.
   */
  async function seed(unparseable = false): Promise<PgliteEngine> {
    const engine = await openEngine({ dataDir: 'memory://' });
    await loadSchema(engine, { sql: SCHEMA_SQL, version: 1 });
    await claimStoreOwner(engine, 'user-1');
    await createPgliteIntentPersistence(engine, WS).insert({
      id: asIntentId(INTENT_ID),
      entityId: NOTE_ID,
      change: { title: 'typed offline, never sent' },
      expectedRevision: 3,
      auditLabel: 'note.title.update',
      status: 'queued',
      ts: 1,
    });
    await engine.exec("INSERT INTO notes (id, title) VALUES (gen_random_uuid(), 'cached');");
    if (unparseable) {
      await engine.exec('ALTER TABLE intents DROP CONSTRAINT intents_status_check;');
      await engine.query(
        `INSERT INTO intents (id, entity_id, workspace_id, change, expected_revision, audit_label, status, ts)
         VALUES ($1, $2, $3, '{}', 3, 'note.title.update', 'parked', 2)`,
        [PARKED_ID, NOTE_ID, WS]
      );
    }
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
  function boot(engine: PgliteEngine, schema: { sql: string; version: number }, userId = 'user-1') {
    return bootCoordinator<{ title: string }>({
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

  it('bootCoordinator keeps the preserved intents when the boot dies after the drop', async () => {
    const engine = await seed();
    await expect(boot(dyingAfter(engine, /DELETE FROM statebloom_meta/), V2)).rejects.toThrow(
      'tab closed'
    );
    expect(await readSchemaVersion(engine)).toBe(1);
    // The owner stamp is intact too: another user is still refused.
    await expect(boot(engine, V2, 'user-2')).rejects.toBeInstanceOf(StoreOwnerError);

    const coordinator = await boot(engine, V2);
    expect(coordinator.snapshot().intents.map((it) => it.id)).toEqual([INTENT_ID]);
    expect(await readSchemaVersion(engine)).toBe(2);
    await engine.close();
  });

  it('an interrupted discard leaves the intents and the quarantine as they were', async () => {
    for (const death of [
      /INSERT INTO statebloom_intent_quarantine/,
      /DROP TABLE IF EXISTS "intents"/,
      /DELETE FROM statebloom_meta/,
    ]) {
      const engine = await seed(true);
      await expect(boot(dyingAfter(engine, death), V2)).rejects.toThrow('tab closed');
      expect(await storedIntentIds(engine)).toEqual([INTENT_ID, PARKED_ID]);
      expect(await countQuarantinedIntents(engine)).toBe(0);
      expect(await readSchemaVersion(engine)).toBe(1);

      const coordinator = await boot(engine, V2);
      expect(coordinator.snapshot().intents.map((it) => it.id)).toEqual([INTENT_ID]);
      expect((await readQuarantinedIntents(engine)).map((entry) => entry.intent['id'])).toEqual([
        PARKED_ID,
      ]);
      await engine.close();
    }
  });

  it('refuses a boot with an older schema version than the stored one, and changes nothing', async () => {
    const engine = await seed();
    await boot(engine, V2);
    await engine.exec("INSERT INTO notes (id, title) VALUES (gen_random_uuid(), 'cached');");

    const submit = vi.fn(() => new Promise<never>(() => {}));
    const error: unknown = await bootCoordinator<{ title: string }>({
      engine,
      schema: { sql: SCHEMA_SQL, version: 1 },
      submit: { submit },
      userId: 'user-1',
      workspaceId: WS,
    }).catch((e) => e);
    expect(error).toBeInstanceOf(SchemaDowngradeError);
    expect((error as SchemaDowngradeError).failure).toBe('schema-downgrade');
    await expect(
      discardStaleSchema(engine, { sql: SCHEMA_SQL, version: 1 })
    ).rejects.toBeInstanceOf(SchemaDowngradeError);

    expect(submit).not.toHaveBeenCalled();
    expect(await readSchemaVersion(engine)).toBe(2);
    expect(await noteCount(engine)).toBe('1');
    expect(await storedIntentIds(engine)).toEqual([INTENT_ID]);
    const again = await boot(engine, V2);
    expect(again.snapshot().intents.map((it) => it.id)).toEqual([INTENT_ID]);
    expect(await noteCount(engine)).toBe('1');
    await engine.close();
  });

  it('bootCoordinator keeps the preserved intents when the boot dies after the new stamp', async () => {
    const engine = await seed();
    await expect(boot(dyingAfter(engine, /INSERT INTO statebloom_meta/), V2)).rejects.toThrow(
      'tab closed'
    );

    const coordinator = await boot(engine, V2);
    expect(coordinator.snapshot().intents.map((it) => it.id)).toEqual([INTENT_ID]);
    expect(await readSchemaVersion(engine)).toBe(2);
    await engine.close();
  });

  it('a re-insert that throws leaves the previous schema and intents recoverable on the next boot', async () => {
    const engine = await seed();
    // The new DDL refuses the preserved row, so its re-insert throws.
    const tightened = SCHEMA_SQL.replace(
      'audit_label text NOT NULL,',
      "audit_label text NOT NULL CHECK (audit_label <> 'note.title.update'),"
    );
    await expect(boot(engine, { sql: tightened, version: 2 })).rejects.toThrow();
    expect(await readSchemaVersion(engine)).toBe(1);
    expect(await noteCount(engine)).toBe('1');
    expect((await loadIntents(engine, WS)).map((it) => it.id)).toEqual([INTENT_ID]);

    const coordinator = await boot(engine, V2);
    expect(coordinator.snapshot().intents.map((it) => it.id)).toEqual([INTENT_ID]);
    await engine.close();
  });

  it('a preserved conflict keeps its conflict_snapshot across a schema-upgrade boot', async () => {
    const engine = await seed();
    await createPgliteIntentPersistence(engine, WS).update(asIntentId(INTENT_ID), 'rejected', 5, {
      revision: 7,
      value: { title: 'server title' },
    });

    const log = (await boot(engine, V2)).snapshot();
    expect(log.conflicts).toEqual([
      {
        intentId: INTENT_ID,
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
    const v1 = { sql: SCHEMA_SQL, version: 1 };
    expect((await boot(engine, v1)).snapshot().intents).toEqual([]);
    expect(await readSchemaVersion(engine)).toBe(1);

    await createPgliteIntentPersistence(engine, WS).insert({
      id: asIntentId(INTENT_ID),
      entityId: NOTE_ID,
      change: { title: 'queued' },
      expectedRevision: 3,
      auditLabel: 'note.title.update',
      status: 'queued',
      ts: 1,
    });
    await engine.exec("INSERT INTO notes (id, title) VALUES (gen_random_uuid(), 'cached');");
    const coordinator = await boot(engine, v1);
    expect(coordinator.snapshot().intents.map((it) => it.id)).toEqual([INTENT_ID]);
    expect(await noteCount(engine)).toBe('1');
    expect(await readSchemaVersion(engine)).toBe(1);
    await engine.close();
  });

  it('preserves no rows from an old-shape or absent intents table', async () => {
    const NOTES_ONLY = SCHEMA_SQL.slice(SCHEMA_SQL.indexOf('CREATE TABLE notes'));

    const oldShape = await openEngine({ dataDir: 'memory://' });
    await loadSchema(oldShape, {
      sql: `CREATE TABLE intents (\n  id uuid PRIMARY KEY,\n  payload jsonb\n);\n\n${NOTES_ONLY}`,
      version: 1,
    });
    await oldShape.exec(`INSERT INTO intents (id, payload) VALUES ('${INTENT_ID}', '{}');`);
    expect((await boot(oldShape, V2)).snapshot().intents).toEqual([]);
    expect(await readSchemaVersion(oldShape)).toBe(2);
    // The old-shape row is not lost: it is in the quarantine, whole.
    expect((await readQuarantinedIntents(oldShape)).map((entry) => entry.intent)).toEqual([
      { id: INTENT_ID, payload: {} },
    ]);
    await oldShape.close();

    const absent = await openEngine({ dataDir: 'memory://' });
    await loadSchema(absent, { sql: NOTES_ONLY, version: 1 });
    expect((await boot(absent, V2)).snapshot().intents).toEqual([]);
    expect(await readSchemaVersion(absent)).toBe(2);
    await absent.close();
  });
});

describe("bootCoordinator and the store's owner", () => {
  const NOTE_ID = asEntityId('5e8a1b2c-3d4e-4f5a-8b6c-7d8e9f0a1b2c');
  const V1 = { sql: SCHEMA_SQL, version: 1 };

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
      transaction: (fn) => engine.transaction((tx) => fn(wrapTx(tx))),
    };
  }

  async function queueIntent(engine: PgliteEngine): Promise<void> {
    await createPgliteIntentPersistence(engine, WS).insert({
      id: asIntentId(INTENT_ID),
      entityId: NOTE_ID,
      change: { title: 'written by user-1, never sent' },
      expectedRevision: 3,
      auditLabel: 'note.title.update',
      status: 'queued',
      ts: 1,
    });
  }

  function boot(
    engine: PgliteEngine,
    userId: string,
    options: { schema?: { sql: string; version: number }; submit?: () => Promise<never> } = {}
  ) {
    return bootCoordinator<{ title: string }>({
      engine,
      ...(options.schema === undefined ? {} : { schema: options.schema }),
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

    // A caller that created only the log has no `statebloom_meta`: the boot creates it and stamps.
    const bare = await openEngine({ dataDir: 'memory://' });
    await bare.exec(SCHEMA_SQL.slice(0, SCHEMA_SQL.indexOf('CREATE TABLE notes')));
    await boot(bare, 'user-1');
    await expect(boot(bare, 'user-2')).rejects.toBeInstanceOf(StoreOwnerError);
    await bare.close();
  });

  it('a stale-schema discard keeps the owner stamp: a bumped version does not let another user in', async () => {
    const engine = await openEngine({ dataDir: 'memory://' });
    await boot(engine, 'user-1', { schema: V1 });
    await queueIntent(engine);

    const upgraded = await boot(engine, 'user-1', { schema: { sql: SCHEMA_SQL, version: 2 } });
    expect(upgraded.snapshot().intents.map((it) => it.id)).toEqual([INTENT_ID]);
    await expect(
      boot(engine, 'user-2', { schema: { sql: SCHEMA_SQL, version: 3 } })
    ).rejects.toBeInstanceOf(StoreOwnerError);
    expect(await readSchemaVersion(engine)).toBe(2);
    expect(await intentIds(engine)).toEqual([INTENT_ID]);

    // `discardStaleSchema` on its own keeps it too.
    await discardStaleSchema(engine, { sql: SCHEMA_SQL, version: 4 });
    await loadSchema(engine, { sql: SCHEMA_SQL, version: 4 });
    await expect(boot(engine, 'user-2')).rejects.toBeInstanceOf(StoreOwnerError);
    await engine.close();
  });

  it("takeOver drops the other user's store in the boot transaction: nothing of theirs is loaded or sent", async () => {
    const engine = await openEngine({ dataDir: 'memory://' });
    await boot(engine, 'user-1', { schema: V1 });
    await queueIntent(engine);
    await engine.exec("INSERT INTO notes (id, title) VALUES (gen_random_uuid(), 'cached');");

    const submit = vi.fn(() => new Promise<never>(() => {}));
    const taken = await bootCoordinator<{ title: string }>({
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
    await createPgliteIntentPersistence(engine, WS).insert({
      id: asIntentId(INTENT_ID),
      entityId: NOTE_ID,
      change: { title: 'written by user-2' },
      expectedRevision: 3,
      auditLabel: 'note.title.update',
      status: 'queued',
      ts: 1,
    });
    await bootCoordinator<{ title: string }>({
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
      bootCoordinator<{ title: string }>({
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
    const WITH_RETIRED = {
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
      return bootCoordinator<{ title: string }>({
        engine,
        schema: { sql: SCHEMA_SQL, version },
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
      await boot(engine, 'user-1', { schema: { sql: SCHEMA_SQL, version: 2 } });
      await boot(engine, 'user-1', { schema: { sql: SCHEMA_SQL, version: 3 } });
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
          await boot(engine, 'user-1', { schema: { sql: SCHEMA_SQL, version: 2 } });
        }
        const before = await tables(engine);

        await expect(takeOver(engine, 'user-2', 2)).rejects.toBeInstanceOf(StoreOwnerError);

        expect(await tables(engine)).toEqual(before);
        expect(await intentIds(engine)).toEqual([INTENT_ID]);
        const drafts = await engine.query<{ body: string }>('SELECT body FROM drafts');
        expect(drafts.rows).toEqual([{ body: 'private to user-1' }]);
        await expect(
          boot(engine, 'user-2', { schema: { sql: SCHEMA_SQL, version: 2 } })
        ).rejects.toBeInstanceOf(StoreOwnerError);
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
      await boot(engine, 'user-1', { schema: { sql: SCHEMA_SQL, version: 2 } });
      await wipeSchema(engine, { sql: SCHEMA_SQL, version: 2 });
      expect(await tables(engine)).toEqual([]);
      await wipeSchema(engine, { sql: SCHEMA_SQL, version: 2 }); // nothing left: a no-op
      await engine.close();

      const legacy = await seed();
      await queueIntent(legacy);
      await forgetInventory(legacy);
      await wipeSchema(legacy, { sql: SCHEMA_SQL, version: 2 });
      expect(await tables(legacy)).toEqual([...RETIRED, 'statebloom_meta'].toSorted());
      const next = { schema: { sql: SCHEMA_SQL, version: 2 } };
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

describe('wipeStore', () => {
  const V1 = { sql: SCHEMA_SQL, version: 1 };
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
    return bootCoordinator<{ title: string }>({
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
      entityId: NOTE_A,
      change: { title: 'unsent at sign-out' },
      expectedRevision: 3,
      auditLabel: 'note.title.update',
      ts: 1,
    });
    await engine.exec("INSERT INTO notes (id, title) VALUES (gen_random_uuid(), 'cached');");

    await wipeStore({ coordinator, engine, schema: V1, workspaceId: WS });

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
      workspaceId: WS,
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
        entityId,
        change: { title: 'unsent at sign-out' },
        expectedRevision: 3,
        auditLabel: 'note.title.update',
        ts,
      });
    }
    const flushed = coordinator.flush();
    await vi.waitFor(() => expect(submit).toHaveBeenCalledTimes(1));

    await wipeStore({ coordinator, engine, schema: V1, workspaceId: WS });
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

  it('drops the tables and keeps the intents when only the DDL changed', async () => {
    const engine = await openEngine({ dataDir: 'memory://' });
    await loadSchema(engine, { sql: SCHEMA_SQL, version: 1 });
    await createPgliteIntentPersistence(engine, WS).insert({
      id: asIntentId(INTENT_ID),
      entityId: asEntityId('5e8a1b2c-3d4e-4f5a-8b6c-7d8e9f0a1b2c'),
      change: { title: 'unsent' },
      expectedRevision: 1,
      auditLabel: 'note.title.update',
      status: 'queued',
      ts: 1,
    });

    const check = await discardStaleSchema(engine, { sql: CHANGED_SQL, version: 1 });
    expect(check).toMatchObject({
      discarded: true,
      reason: 'ddl-hash',
      priorVersion: 1,
      intentCount: 1,
    });
    await loadSchema(engine, { sql: CHANGED_SQL, version: 1 });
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
    await loadSchema(engine, { sql: SCHEMA_SQL, version: 1 });
    await engine.exec("DELETE FROM statebloom_meta WHERE key = 'ddl_hash';");
    expect(await discardStaleSchema(engine, { sql: CHANGED_SQL, version: 1 })).toMatchObject({
      discarded: false,
    });
    await engine.close();
  });
});

describe('the intent quarantine', () => {
  const NOTE_ID = asEntityId('5e8a1b2c-3d4e-4f5a-8b6c-7d8e9f0a1b2c');
  const PARKED_ID = 'd1b9023f-8a4e-4c32-af66-1e7a3b5c9da2';
  // The DDL of version 1 as a newer build ships it: one more status, so only the hash differs.
  const NEWER_SQL = SCHEMA_SQL.replace("'abandoned')", "'abandoned', 'parked')");
  const V1 = { sql: SCHEMA_SQL, version: 1 };
  const V2 = { sql: SCHEMA_SQL, version: 2 };

  /**
   * A store of `user-1` written by the newer build: one queued intent and one row whose `status`
   * this build does not know.
   */
  async function seed(): Promise<PgliteEngine> {
    const engine = await openEngine({ dataDir: 'memory://' });
    await loadSchema(engine, { sql: NEWER_SQL, version: 1 });
    await claimStoreOwner(engine, 'user-1');
    await createPgliteIntentPersistence(engine, WS).insert({
      id: asIntentId(INTENT_ID),
      entityId: NOTE_ID,
      change: { title: 'typed offline, never sent' },
      expectedRevision: 3,
      auditLabel: 'note.title.update',
      status: 'queued',
      ts: 1,
    });
    await engine.query(
      `INSERT INTO intents (id, entity_id, workspace_id, change, expected_revision, audit_label, status, ts)
       VALUES ($1, $2, $3, $4::jsonb, 3, 'note.title.update', 'parked', 2)`,
      [PARKED_ID, NOTE_ID, WS, JSON.stringify({ title: 'parked by the newer build' })]
    );
    return engine;
  }

  function boot(
    engine: PgliteEngine,
    schema: { sql: string; version: number },
    options: { onBootReport?: (report: BootReport) => void; takeOver?: true; userId?: string } = {}
  ) {
    return bootCoordinator<{ title: string }>({
      engine,
      schema,
      submit: { submit: () => new Promise(() => {}) },
      userId: options.userId ?? 'user-1',
      workspaceId: WS,
      ...(options.onBootReport === undefined ? {} : { onBootReport: options.onBootReport }),
      ...(options.takeOver === undefined ? {} : { takeOver: options.takeOver }),
    });
  }

  it('a discard keeps the good intents, quarantines an unparseable row whole and reports both', async () => {
    const engine = await seed();
    const reports: BootReport[] = [];
    const coordinator = await boot(engine, V1, { onBootReport: (report) => reports.push(report) });

    expect(coordinator.snapshot().intents.map((it) => it.id)).toEqual([INTENT_ID]);
    expect(reports).toHaveLength(1);
    expect(reports[0]).toMatchObject({
      quarantinedAtLoad: 0,
      schema: {
        discarded: true,
        reason: 'ddl-hash',
        priorVersion: 1,
        intentCount: 2,
        quarantined: 1,
      },
    });
    expect(reports[0]?.schema?.preservedIntents.map((it) => it.id)).toEqual([INTENT_ID]);
    const quarantined = await readQuarantinedIntents(engine);
    expect(quarantined).toEqual([
      {
        id: expect.any(Number),
        intent: {
          id: PARKED_ID,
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
    expect(reports[0]?.schema).toMatchObject({
      discarded: true,
      reason: 'version',
      quarantined: 0,
    });
    expect(await countQuarantinedIntents(engine)).toBe(1);

    await boot(engine, V2, { takeOver: true, userId: 'user-2' });
    expect(await countQuarantinedIntents(engine)).toBe(0);
    await engine.close();

    const wiped = await seed();
    const coordinator = await boot(wiped, V1);
    expect(await countQuarantinedIntents(wiped)).toBe(1);
    await wipeStore({ coordinator, engine: wiped, schema: V1, workspaceId: WS });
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

  it('drops a quoted-name table on a stale schema', async () => {
    const engine = await openEngine({ dataDir: 'memory://' });
    const v1 = { sql: 'CREATE TABLE "Tasks" (id text);\n', version: 1 };
    await loadSchema(engine, v1);
    await engine.exec(`INSERT INTO "Tasks" (id) VALUES ('x');`);
    await discardStaleSchema(engine, { ...v1, version: 2 });
    const res = await engine.query<{ n: string }>(
      "SELECT count(*)::text AS n FROM pg_tables WHERE tablename = 'Tasks'"
    );
    expect(res.rows[0]?.n).toBe('0');
  });
});
