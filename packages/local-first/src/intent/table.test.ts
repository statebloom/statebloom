// The library owns `intents`: an application schema may not declare it, a later version of it keeps
// what an existing store holds, and every write is stored with the table of its entity.
import { afterEach, describe, expect, expectTypeOf, it, vi } from 'vitest';
import { asEntityId, asIntentId, asWorkspaceId } from '@statebloom/core';
import { createStore, type StoreHandle, type StoreOptions } from '../client.js';
import { createQueryBuilder } from '../client-db.js';
import { ClientSchemaError } from '../client-schema-error.js';
import { openEngine, type PgliteEngine } from '../engine.js';
import { optimisticEntity, type EntityOverlayDescriptor } from '../projection/entity-overlay.js';
import { SchemaDowngradeError } from '../schema-downgrade.js';
import {
  discardStaleSchema,
  loadSchema,
  upgradeSchema,
  type ClientSchema,
} from '../schema-loader.js';
import { bootCoordinator } from './bindings.js';
import type { WritePathCoordinator } from './coordinator.js';
import type { NewIntent } from './machine.js';
import { INTENTS_STEPS } from './table.js';

interface Note {
  title: string;
}

const WS = asWorkspaceId('abcdef00-2222-4222-8222-222222222222');
const NOTE = '00000001-1111-4111-8111-111111111111';
const NOTES = `CREATE TABLE notes (
  id uuid PRIMARY KEY,
  title text,
  revision integer NOT NULL DEFAULT 1,
  deleted_at timestamptz
);
`;
const SCHEMA = { entities: { notes: 'id' }, sql: NOTES, version: 1 } satisfies ClientSchema;

const engines: PgliteEngine[] = [];
afterEach(async () => {
  for (const engine of engines.splice(0)) await engine.close();
});
async function open(): Promise<PgliteEngine> {
  const engine = await openEngine({ dataDir: 'memory://' });
  engines.push(engine);
  return engine;
}

const boot = <Table extends string>(engine: PgliteEngine, schema: ClientSchema<Table>) =>
  bootCoordinator<Note, Table>({
    engine,
    schema,
    submit: { submit: () => new Promise(() => {}) },
    userId: 'user-1',
    workspaceId: WS,
  });

const edit = (n: number, entity = NOTE): NewIntent<Note, 'notes'> => ({
  id: asIntentId(`write-${n}`),
  entityTable: 'notes',
  entityId: asEntityId(entity),
  change: { title: `edit ${n}` },
  expectedRevision: 1,
  auditLabel: 'note.title.update',
  ts: n,
});

const tables = async (engine: PgliteEngine) =>
  (
    await engine.query<{ name: string }>(
      'SELECT tablename::text AS name FROM pg_tables WHERE schemaname = current_schema()'
    )
  ).rows.map((row) => row.name);

describe('an application schema with a mistake about the tables', () => {
  const INTENTS = 'CREATE TABLE intents (id uuid PRIMARY KEY);\n';
  const loaders: ReadonlyArray<
    readonly [string, (engine: PgliteEngine, schema: ClientSchema) => Promise<unknown>]
  > = [
    ['bootCoordinator', boot],
    ['upgradeSchema', upgradeSchema],
    ['loadSchema', loadSchema],
    ['discardStaleSchema', discardStaleSchema],
  ];

  it.each(loaders)(
    '%s refuses one that declares `intents`, and creates nothing',
    async (_, load) => {
      const engine = await open();
      const error: unknown = await load(engine, { ...SCHEMA, sql: `${INTENTS}\n${NOTES}` }).catch(
        (e) => e
      );
      expect(error).toBeInstanceOf(ClientSchemaError);
      expect(error).toMatchObject({
        failure: 'client-schema',
        message: expect.stringMatching(/declares intents.*remove the CREATE TABLE statement/),
      });
      expect(await tables(engine)).toEqual([]);
    }
  );

  it.each([
    ['in the block of another table', NOTES + INTENTS],
    ['with a quoted name', `${NOTES}\ncreate table if not exists "intents" (id text);`],
    ['the stamps', `${NOTES}\nCREATE TABLE statebloom_meta (key text);`],
  ])('sees it %s', async (_, sql) => {
    await expect(boot(await open(), { ...SCHEMA, sql })).rejects.toBeInstanceOf(ClientSchemaError);
  });

  it('does not take a comment or another name for it', async () => {
    const sql = `-- CREATE TABLE intents (…) is the library's\n${NOTES}\nCREATE TABLE intents_archive (id text);`;
    await expect(boot(await open(), { ...SCHEMA, sql })).resolves.toBeDefined();
  });

  it('is refused for an entity table its sql does not define', async () => {
    const schema = { ...SCHEMA, entities: { notes: 'id', Tags: 'id' } };
    await expect(boot(await open(), schema)).rejects.toThrow(/entities name Tags/);
  });
});

describe('a later version of the `intents` table', () => {
  const steps = INTENTS_STEPS as string[];
  const released = steps.length;
  afterEach(() => {
    steps.length = released;
  });

  /** Everything a boot must not lose, without the made-up column or the status a boot's own flush changes. */
  async function contents(engine: PgliteEngine) {
    const intents = await engine.query<{ row: Record<string, unknown> }>(
      "SELECT to_jsonb(i) - 'made_up' - 'status' AS row FROM intents i ORDER BY ts"
    );
    const notes = await engine.query('SELECT * FROM notes');
    return { intents: intents.rows.map(({ row }) => row), notes: notes.rows };
  }

  async function seeded(): Promise<PgliteEngine> {
    const engine = await open();
    const coordinator = await boot(engine, SCHEMA);
    await engine.exec(`INSERT INTO notes (id, title) VALUES ('${NOTE}', 'synced');`);
    await coordinator.emit(edit(1));
    await coordinator.emit(edit(2, '00000002-1111-4111-8111-111111111111'));
    return engine;
  }

  it('keeps the unsent writes and the synced rows, and takes new writes', async () => {
    const engine = await seeded();
    const before = await contents(engine);
    expect(before.intents).toHaveLength(2);
    expect(before.notes).toHaveLength(1);

    steps.push("ALTER TABLE intents ADD COLUMN made_up text NOT NULL DEFAULT 'none';");
    const reports: unknown[] = [];
    const coordinator = await bootCoordinator({
      engine,
      onBootReport: (report) => reports.push(report),
      schema: SCHEMA,
      submit: { submit: () => new Promise<never>(() => {}) },
      userId: 'user-1',
      workspaceId: WS,
    });

    expect(await contents(engine)).toEqual(before);
    expect(reports).toEqual([
      {
        quarantinedAtLoad: 0,
        revoked: [],
        schema: { discarded: false, priorVersion: 1, reason: null },
      },
    ]);
    expect(coordinator.snapshot().intents.map((it) => it.id)).toEqual(['write-1', 'write-2']);
    await coordinator.emit(edit(3));
    const added = await engine.query('SELECT id, made_up FROM intents ORDER BY ts');
    expect(added.rows.at(-1)).toEqual({ id: 'write-3', made_up: 'none' });
  });

  it('is refused by the version before it, which changes nothing', async () => {
    const engine = await seeded();
    steps.push('ALTER TABLE intents ADD COLUMN made_up text;');
    await boot(engine, SCHEMA);
    steps.length = released;
    const before = await contents(engine);

    const newer = { ...SCHEMA, version: 2 };
    for (const refused of [
      () => boot(engine, SCHEMA),
      () => boot(engine, newer), // a new schema version does not get past it either
      () => upgradeSchema(engine, newer),
      () => discardStaleSchema(engine, newer),
      () => loadSchema(engine, SCHEMA),
    ]) {
      await expect(refused()).rejects.toBeInstanceOf(SchemaDowngradeError);
    }

    expect(await contents(engine)).toEqual(before);
    const column = await engine.query('SELECT made_up FROM intents');
    expect(column.rows).toHaveLength(2);
  });

  it('that fails half way leaves the table and its version as they were', async () => {
    const engine = await seeded();
    const before = await contents(engine);
    steps.push(
      'ALTER TABLE intents ADD COLUMN made_up text;',
      'ALTER TABLE missing ADD COLUMN a int;'
    );
    await expect(boot(engine, SCHEMA)).rejects.toThrow();
    steps.length = released;

    expect(await contents(engine)).toEqual(before);
    expect((await boot(engine, SCHEMA)).snapshot().intents).toHaveLength(2);
  });
});

describe('the table of a write', () => {
  it('is stored with it, and a boot without the schema loads it back', async () => {
    const engine = await open();
    await loadSchema(engine, SCHEMA);
    const options = {
      engine,
      entities: SCHEMA.entities,
      submit: { submit: () => new Promise<never>(() => {}) },
      userId: 'user-1',
      workspaceId: WS,
    };
    await (await bootCoordinator<Note, 'notes'>(options)).emit(edit(1));

    const stored = await engine.query('SELECT entity_table, entity_id FROM intents');
    expect(stored.rows).toEqual([{ entity_table: 'notes', entity_id: NOTE }]);
    const reloaded = await bootCoordinator<Note, 'notes'>(options);
    expect(reloaded.snapshot().intents[0]?.entityTable).toBe('notes');
  });

  it.each(['folders', 'intents', 'toString'])(
    'must be one of the entities: %s is refused before anything is stored',
    async (entityTable) => {
      const engine = await open();
      const coordinator = await boot(engine, SCHEMA);
      const told = vi.fn();
      coordinator.subscribeSyncState(told);

      const write = { ...edit(1), entityTable } as unknown as NewIntent<Note, 'notes'>;
      await expect(coordinator.emit(write)).rejects.toThrow(`names the table "${entityTable}"`);

      expect(coordinator.snapshot().intents).toEqual([]);
      expect((await engine.query('SELECT id FROM intents')).rows).toEqual([]);
      expect(told).not.toHaveBeenCalled();
    }
  );

  it('is a type error when it is missing or not in the schema', () => {
    type AppStore = StoreHandle<keyof typeof SCHEMA.entities>;
    type Spec = Parameters<AppStore['emit']>[0];
    expectTypeOf<Spec['entityTable']>().toEqualTypeOf<'notes'>();
    expectTypeOf<Omit<Spec, 'entityTable'>>().not.toExtend<Spec>();
    expectTypeOf<Omit<Spec, 'entityTable'> & { entityTable: 'folders' }>().not.toExtend<Spec>();
    // Without the names, no write type-checks, rather than every one.
    const unnamed = () => createStore({} as StoreOptions);
    type Unnamed = Awaited<ReturnType<typeof unnamed>>;
    expectTypeOf<Parameters<Unnamed['emit']>[0]['entityTable']>().toEqualTypeOf<never>();

    type Coordinator = WritePathCoordinator<Note, 'notes'>;
    expectTypeOf<NewIntent<Note, 'notes'>>().toExtend<Parameters<Coordinator['emit']>[0]>();
    expectTypeOf<NewIntent<Note, 'folders'>>().not.toExtend<Parameters<Coordinator['emit']>[0]>();
    // A boot takes them from the schema.
    const booted = () =>
      bootCoordinator({
        engine: {} as PgliteEngine,
        schema: SCHEMA,
        submit: { submit: async (_: unknown) => ({ type: 'reject' as const }) },
        userId: 'user-1',
        workspaceId: WS,
      });
    type Booted = Awaited<ReturnType<typeof booted>>;
    expectTypeOf<Parameters<Booted['emit']>[0]['entityTable']>().toEqualTypeOf<'notes'>();
  });
});

// `entity_id` is text whatever the application uses, so the id column of the entity's table is what
// still decides the scheme.
describe('the ids of a write', () => {
  const overlay: EntityOverlayDescriptor<never> = {
    baseTable: 'items',
    passthroughTypes: {} as Record<never, never>,
    scopeColumns: [],
  };
  const shown = async (engine: PgliteEngine) => {
    const query = createQueryBuilder<object>()
      .selectFrom((qb) => optimisticEntity(qb as never, overlay, ['title']).as('t'))
      .select(['id', 'title'] as never)
      .orderBy('title' as never)
      .compile();
    return (await engine.query(query.sql, query.parameters)).rows;
  };
  const store = async (type: string) => {
    const engine = await open();
    const schema = {
      entities: { items: 'id' },
      sql: NOTES.replace('notes', 'items').replace('uuid', type),
      version: 1,
    } satisfies ClientSchema;
    return { coordinator: await boot(engine, schema), engine };
  };
  const write = (n: number, id: string, revision: number): NewIntent<Note, 'items'> => ({
    ...edit(n, id),
    entityTable: 'items',
    expectedRevision: revision,
  });

  it.each([
    {
      type: 'uuid',
      synced: NOTE,
      created: 'ABCDEF01-1111-4111-8111-111111111111',
      stored: 'abcdef01-1111-4111-8111-111111111111',
      read: 'abcdef01-1111-4111-8111-111111111111',
    },
    { type: 'integer', synced: '7', created: '08', stored: '8', read: 8 },
    { type: 'text', synced: 'note_1', created: '01J9ZK', stored: '01J9ZK', read: '01J9ZK' },
  ])('$type: overlays a synced row and shows a create', async (t) => {
    const { coordinator, engine } = await store(t.type);
    await engine.exec(`INSERT INTO items (id, title) VALUES ('${t.synced}', 'synced');`);
    await coordinator.emit(write(1, t.synced, 1));
    await coordinator.emit(write(2, t.created, 0));

    expect(await shown(engine)).toEqual([
      { id: t.type === 'integer' ? 7 : t.synced, title: 'edit 1' },
      { id: t.read, title: 'edit 2' },
    ]);
    const stored = await engine.query('SELECT entity_id FROM intents ORDER BY ts');
    expect(stored.rows).toEqual([{ entity_id: t.synced }, { entity_id: t.stored }]);
  });

  it.each([
    ['uuid', 'not-a-uuid'],
    ['integer', '1.5'],
    ['text', ''],
  ])('%s: refuses %j, and nothing of the write stays', async (type, id) => {
    const { coordinator, engine } = await store(type);
    await expect(coordinator.emit(write(1, id, 0))).rejects.toThrow();
    expect(coordinator.snapshot().intents).toEqual([]);
    expect((await engine.query('SELECT id FROM intents')).rows).toEqual([]);
    expect(await shown(engine)).toEqual([]);
  });

  it('finds the writes of a workspace booted with another spelling of its UUID', async () => {
    const engine = await open();
    await (await boot(engine, SCHEMA)).emit(edit(1));
    const respelt = await bootCoordinator<Note, 'notes'>({
      engine,
      schema: SCHEMA,
      submit: { submit: () => new Promise(() => {}) },
      userId: 'user-1',
      workspaceId: asWorkspaceId(WS.toUpperCase()),
    });
    expect(respelt.snapshot().intents).toHaveLength(1);
  });
});
