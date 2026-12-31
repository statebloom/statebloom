import { describe, expect, it } from 'vitest';
import { readTables } from './catalog.js';
import { ClientSchemaError } from './client-schema-error.js';
import { openEngine, type PgliteEngine } from './engine.js';
import {
  buildTableBlocks,
  guardDdl,
  applySchema,
  parseTableName,
  partitionSchemaDdl,
  splitSchemaBlocks,
  type ClientSchema,
} from './schema-loader.js';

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
    const engine = await openEngine();
    await applySchema(engine, { entities: {}, sql });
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
});

describe('applySchema', () => {
  const withIndexes = (count: number): ClientSchema => ({
    entities: {},
    sql: `CREATE TABLE t (id text PRIMARY KEY, n integer);
${Array.from({ length: count }, (_, i) => `CREATE INDEX "T ${i}" ON t (n);`).join('\n')}
`,
  });
  const indexes = async (engine: PgliteEngine): Promise<number> => {
    const { rows } = await engine.query<{ n: number }>(
      "SELECT count(*)::int AS n FROM pg_indexes WHERE indexname LIKE 'T %'"
    );
    return rows[0]?.n ?? 0;
  };

  it('creates the deferred indexes in one transaction of their own, however many', async () => {
    const engine = await openEngine();
    let transactions = 0;
    const counted: PgliteEngine = {
      ...engine,
      transaction(fn) {
        transactions += 1;
        return engine.transaction(fn);
      },
    };
    await applySchema(counted, withIndexes(20));
    expect(transactions).toBe(2);
    expect(await indexes(engine)).toBe(20);
    await engine.close();
  });

  it('leaves the rows of an engine that has the schema already', async () => {
    const engine = await openEngine();
    await applySchema(engine, withIndexes(2));
    await engine.exec("INSERT INTO t VALUES ('a', 1);");
    await applySchema(engine, withIndexes(2));
    expect((await engine.query('SELECT id FROM t')).rows).toEqual([{ id: 'a' }]);
    expect(await indexes(engine)).toBe(2);
    await engine.close();
  });

  it.each([
    [
      'a table',
      'a',
      'CREATE TABLE a (id text);\n\nCREATE TABLE IF NOT EXISTS "a" (id text, pinned text);',
    ],
    [
      'a unique index',
      'one_per',
      'CREATE TABLE a (id text);\nCREATE UNIQUE INDEX one_per ON a (id);\n\nCREATE TABLE b (id text);\nCREATE UNIQUE INDEX one_per ON b (id);',
    ],
    ['an index named as a table', 'a', 'CREATE TABLE a (id text);\nCREATE INDEX a ON a (id);'],
  ])('refuses %s whose name the sql has already, and creates nothing', async (_, name, sql) => {
    const engine = await openEngine();
    const error: unknown = await applySchema(engine, { entities: {}, sql }).catch((e) => e);
    expect(error).toBeInstanceOf(ClientSchemaError);
    expect(error).toMatchObject({ message: expect.stringContaining(`${name} more than once`) });
    expect((await readTables(engine)).size).toBe(0);
    await engine.close();
  });

  it('does not take a name in a comment for a second one', async () => {
    const engine = await openEngine();
    const sql = "CREATE TABLE a (id text, -- it's not CREATE TABLE a\n  n text);";
    await applySchema(engine, { entities: {}, sql });
    expect([...(await readTables(engine)).keys()]).toContain('a');
    await engine.close();
  });

  it('creates nothing when a statement fails', async () => {
    const engine = await openEngine();
    const sql = 'CREATE TABLE a (id text);\n\nCREATE TABLE b (id missing_type);\n';
    await expect(applySchema(engine, { entities: {}, sql })).rejects.toThrow('missing_type');
    const { rows } = await engine.query(
      "SELECT tablename FROM pg_tables WHERE schemaname = 'public'"
    );
    expect(rows).toEqual([]);
    await engine.close();
  });
});
