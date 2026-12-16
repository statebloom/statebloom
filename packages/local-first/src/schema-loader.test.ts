import { describe, expect, it, vi } from 'vitest';
import { asEntityId, asIntentId, asWorkspaceId } from '@statebloom/core';
import type { Intent } from '@statebloom/boundaries';
import type { IntentSubmitPort } from './intent/coordinator.js';
import type { ServerResult } from './intent/machine.js';
import { openEngine, type PgliteEngine, type PgliteTransaction } from './engine.js';
import { bootCoordinator, wipeStore } from './intent/bindings.js';
import { createPgliteIntentPersistence, loadIntents } from './intent/store.js';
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
} from './schema-loader.js';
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

describe('discardStaleSchema keeps the unsent intent log', () => {
  it('returns the queued intents and their count; they replay after loadSchema', async () => {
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

    await loadSchema(engine, { sql: SCHEMA_SQL, version: 2 });
    const persistence = createPgliteIntentPersistence(engine, WS);
    for (const intent of check.preservedIntents) await persistence.insert(intent);
    expect((await loadIntents(engine, WS)).map((it) => it.id)).toEqual([INTENT_ID]);
    await engine.close();
  });

  it('leaves a fresh DB and a same-version DB untouched', async () => {
    const engine = await openEngine({ dataDir: 'memory://' });
    expect(await discardStaleSchema(engine, { sql: SCHEMA_SQL, version: 1 })).toEqual({
      discarded: false,
      priorVersion: null,
      intentCount: 0,
      preservedIntents: [],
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
      submit: { submit: async () => ({ type: 'ack', serverRevision: 1 }) },
      workspaceId: WS,
    });
    const notes = await engine.query<{ n: string }>('SELECT count(*)::text AS n FROM notes');
    expect(notes.rows[0]?.n).toBe('1');
    await engine.close();
  });
});

describe('bootCoordinator schema upgrade is one atomic unit', () => {
  const NOTE_ID = asEntityId('5e8a1b2c-3d4e-4f5a-8b6c-7d8e9f0a1b2c');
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

  /** A v1 database of `user-1` holding one queued intent and one cached note. */
  async function seed(): Promise<PgliteEngine> {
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
    return engine;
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
    answer({ type: 'ack', serverRevision: 4 });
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
    expect(check).toMatchObject({ discarded: true, priorVersion: 1, intentCount: 1 });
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
