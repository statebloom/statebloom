// The library owns `statebloom_intents`: an application schema may not declare it, and every write is stored with the
// table of its entity.
import { afterEach, describe, expect, expectTypeOf, it, vi } from 'vitest';
import { asEntityId, asIntentId, asWorkspaceId } from '@statebloom/core';
import { createSyncedStore, type StoreHandle, type StoreOptions } from '../client.js';
import { createQueryBuilder } from '../client-db.js';
import { ClientSchemaError } from '../client-schema-error.js';
import { openEngine, type PgliteEngine } from '../engine.js';
import { optimisticEntity, type EntityOverlayDefinition } from '../projection/entity-overlay.js';
import { applySchema, type ClientSchema } from '../schema-loader.js';
import { bootCoordinator } from './bindings.js';
import type { WritePathCoordinator } from './coordinator.js';
import type { NewIntent } from './machine.js';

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
const SCHEMA = { entities: { notes: 'id' }, sql: NOTES } satisfies ClientSchema;

const engines: PgliteEngine[] = [];
afterEach(async () => {
  for (const engine of engines.splice(0)) await engine.close();
});
async function open(): Promise<PgliteEngine> {
  const engine = await openEngine();
  engines.push(engine);
  return engine;
}

const boot = <Table extends string>(engine: PgliteEngine, schema: ClientSchema<Table>) =>
  bootCoordinator<Note, Table>({
    engine,
    schema,
    submit: { submit: () => new Promise(() => {}) },
    workspaceId: WS,
  });

const edit = (n: number, entity = NOTE): NewIntent<Note, 'notes'> => ({
  id: asIntentId(`write-${n}`),
  entityTable: 'notes',
  entityId: asEntityId(entity),
  change: { title: `edit ${n}` },
  op: 'update' as const,
  expectedRevision: 1,
  auditLabel: 'note.title.update',
  createdAt: n,
});

const tables = async (engine: PgliteEngine) =>
  (
    await engine.query<{ name: string }>(
      'SELECT tablename::text AS name FROM pg_tables WHERE schemaname = current_schema()'
    )
  ).rows.map((row) => row.name);

describe('an application schema with a mistake about the tables', () => {
  const INTENTS = 'CREATE TABLE statebloom_intents (id uuid PRIMARY KEY);\n';
  const loaders: ReadonlyArray<
    readonly [string, (engine: PgliteEngine, schema: ClientSchema) => Promise<unknown>]
  > = [
    ['bootCoordinator', boot],
    ['applySchema', applySchema],
  ];

  it.each(loaders)(
    '%s refuses one that declares `statebloom_intents`, and creates nothing',
    async (_, load) => {
      const engine = await open();
      const error: unknown = await load(engine, { ...SCHEMA, sql: `${INTENTS}\n${NOTES}` }).catch(
        (e) => e
      );
      expect(error).toBeInstanceOf(ClientSchemaError);
      expect(error).toMatchObject({
        failure: 'client-schema',
        message: expect.stringMatching(
          /declares statebloom_intents.*remove the CREATE TABLE statement/
        ),
      });
      expect(await tables(engine)).toEqual([]);
    }
  );

  it.each([
    ['in the block of another table', NOTES + INTENTS],
    ['with a quoted name', `${NOTES}\ncreate table if not exists "statebloom_intents" (id text);`],
    ['for the staged rows', `${NOTES}\nCREATE TABLE statebloom_staged_rows (id text);`],
  ])('sees it %s', async (_, sql) => {
    await expect(boot(await open(), { ...SCHEMA, sql })).rejects.toBeInstanceOf(ClientSchemaError);
  });

  it.each([
    'CREATE TABLE public.statebloom_intents (id text);',
    'create table if not exists "public"."statebloom_intents" (id text);',
    'CREATE TABLE public . tags (id text);',
  ])('refuses a schema-qualified name: %s', async (statement) => {
    const engine = await open();
    await expect(boot(engine, { ...SCHEMA, sql: `${NOTES}\n${statement}` })).rejects.toThrow(
      /write the bare table name/
    );
    expect(await tables(engine)).toEqual([]);
  });

  it('does not take a comment or another name for it', async () => {
    const sql = `-- CREATE TABLE statebloom_intents (…) is the library's\n${NOTES}\nCREATE TABLE statebloom_intents_archive (id text);`;
    await expect(boot(await open(), { ...SCHEMA, sql })).resolves.toBeDefined();
  });

  it('leaves the name `intents` to the application', async () => {
    const engine = await open();
    await boot(engine, { ...SCHEMA, sql: `${NOTES}\nCREATE TABLE intents (id text);` });
    expect(await tables(engine)).toEqual(
      expect.arrayContaining(['intents', 'notes', 'statebloom_intents'])
    );
  });

  it('is refused for an entity table its sql does not define', async () => {
    const schema = { ...SCHEMA, entities: { notes: 'id', Tags: 'id' } };
    await expect(boot(await open(), schema)).rejects.toThrow(/entities name Tags/);
  });
});

describe('the table of a write', () => {
  it('is stored with it', async () => {
    const engine = await open();
    await (await boot(engine, SCHEMA)).emit(edit(1));
    const stored = await engine.query('SELECT entity_table, entity_id FROM statebloom_intents');
    expect(stored.rows).toEqual([{ entity_table: 'notes', entity_id: NOTE }]);
  });

  it.each(['folders', 'statebloom_intents', 'toString'])(
    'must be one of the entities: %s is refused before anything is stored',
    async (entityTable) => {
      const engine = await open();
      const coordinator = await boot(engine, SCHEMA);
      const told = vi.fn();
      coordinator.subscribeSyncState(told);

      const write = { ...edit(1), entityTable } as unknown as NewIntent<Note, 'notes'>;
      await expect(coordinator.emit(write)).rejects.toThrow(`names the table "${entityTable}"`);

      expect(coordinator.snapshot().intents).toEqual([]);
      expect((await engine.query('SELECT id FROM statebloom_intents')).rows).toEqual([]);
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
    const unnamed = () => createSyncedStore({} as StoreOptions);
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
        submit: { submit: async (_: unknown) => ({ kind: 'reject' as const }) },
        workspaceId: WS,
      });
    type Booted = Awaited<ReturnType<typeof booted>>;
    expectTypeOf<Parameters<Booted['emit']>[0]['entityTable']>().toEqualTypeOf<'notes'>();
  });
});

// `entity_id` is text whatever the application uses, so the id column of the entity's table is what
// still decides the scheme.
describe('the ids of a write', () => {
  const overlay: EntityOverlayDefinition<never> = {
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
    } satisfies ClientSchema;
    return { coordinator: await boot(engine, schema), engine };
  };
  const write = (n: number, id: string, revision: number): NewIntent<Note, 'items'> => ({
    ...edit(n, id),
    entityTable: 'items',
    op: revision === 0 ? 'create' : 'update',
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
    const stored = await engine.query(
      'SELECT entity_id FROM statebloom_intents ORDER BY created_at'
    );
    expect(stored.rows).toEqual([{ entity_id: t.synced }, { entity_id: t.stored }]);
  });

  it('integer: names the same row in memory as in the query, however the number is spelled', async () => {
    const { coordinator, engine } = await store('integer');
    await engine.exec("INSERT INTO items (id, title) VALUES (8, 'synced');");
    await coordinator.applySync('items', asEntityId('8'), { title: 'synced' }, 1);
    await coordinator.emit(write(1, '08', 1));
    expect(await shown(engine)).toEqual([{ id: 8, title: 'edit 1' }]);
    for (const id of ['8', '08', '+8']) {
      expect(coordinator.project('items', asEntityId(id))?.value.title, id).toBe('edit 1');
    }
    await expect(coordinator.emit(write(2, '08', 0))).rejects.toThrow(
      'a create of a row that exists'
    );
  });

  it.each([
    ['uuid', 'not-a-uuid'],
    ['integer', '1.5'],
    ['text', ''],
  ])('%s: refuses %j, and nothing of the write stays', async (type, id) => {
    const { coordinator, engine } = await store(type);
    await expect(coordinator.emit(write(1, id, 0))).rejects.toThrow();
    expect(coordinator.snapshot().intents).toEqual([]);
    expect((await engine.query('SELECT id FROM statebloom_intents')).rows).toEqual([]);
    expect(await shown(engine)).toEqual([]);
  });
});
