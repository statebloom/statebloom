// `optimisticEntity` in SQLite's SQL, with the same arguments and columns. It folds the overlaying writes
// once per query, as the original does. A column is given as SQLite holds it, not as text, so a caller casts
// nothing. The casts of a create's `change` are the two that change a value.
import type { EntityOverlayDescriptor } from '@statebloom/store';
import { type AliasedRawBuilder, type Kysely, type RawBuilder, sql } from 'kysely';

/** The query, with the two methods of a Kysely one that a projection uses. */
export interface OverlayQuery {
  $castTo<Row>(): { as<Alias extends string>(alias: Alias): AliasedRawBuilder<Row, Alias> };
}

/** What a deliberately broken version leaves out; see broken.test.ts. */
export interface OverlayFaults {
  /** COALESCE in place of key presence: a cleared column shows the old value. */
  readonly ignoresClears?: boolean;
  /** No hidden rows: a deleted row shows until the server answers. */
  readonly ignoresDeletes?: boolean;
}

export function optimisticEntity<DB, Overlayable extends string, Passthrough extends string>(
  _qb: Kysely<DB>,
  descriptor: EntityOverlayDescriptor<Passthrough>,
  columns: ReadonlyArray<Overlayable>,
  passthrough: ReadonlyArray<Passthrough> = [],
  faults: OverlayFaults = {}
): OverlayQuery {
  const table = descriptor.baseTable;
  const id = sql.ref(descriptor.idColumn ?? 'id');
  const revision = sql.ref(descriptor.revisionColumn ?? 'revision');
  const deleted = sql.ref(descriptor.deletedColumn?.name ?? 'deleted_at');
  const plain = [...(descriptor.textColumns ?? []), ...(descriptor.instantColumns ?? [])];
  const casts = new Map<string, string>([
    ...descriptor.scopeColumns.map((it) => [it.name, it.pgType] as const),
    ...Object.entries<string>(descriptor.passthroughTypes),
    ...(descriptor.instantColumns ?? []).map((name) => [name, 'timestamptz'] as const),
  ]);
  const path = (name: string) => sql.lit(`$."${name}"`);
  const created = (name: string) => {
    const value = sql`c.change ->> ${path(name)}`;
    switch (casts.get(name)) {
      case 'timestamptz':
        return sql`sb_instant(${value})`;
      case 'uuid':
        return sql`sb_uuid(${value})`;
      default:
        return value;
    }
  };
  const overlaid = (name: string, base: RawBuilder<unknown>) =>
    faults.ignoresClears === true
      ? sql`coalesce(o.change ->> ${path(name)}, ${base}) AS ${sql.ref(name)}`
      : sql`CASE WHEN json_type(o.change, ${path(name)}) IS NULL THEN ${base} ELSE o.change ->> ${path(name)} END AS ${sql.ref(name)}`;
  const own = [
    ...descriptor.scopeColumns.map((it) => it.name),
    descriptor.deletedColumn?.name ?? 'deleted_at',
    ...plain,
    ...passthrough,
  ];
  const list = (parts: ReadonlyArray<RawBuilder<unknown>>) => sql.join(parts, sql`, `);

  const query = sql`(
    WITH active AS MATERIALIZED (
      SELECT i.entity_id, i.op, i.change, i.ts, i.id, b.${id} IS NULL AS is_new
      FROM intents AS i LEFT JOIN ${sql.table(table)} AS b ON b.${id} = i.entity_id
      WHERE i.entity_table = ${sql.lit(table)}
        AND i.status IN ('queued', 'pending', 'confirmed')
        AND (i.status <> 'confirmed' OR b.${id} IS NULL OR b.${revision} < i.server_revision)
    ), sets AS (
      -- The newest write of each key. json_group_object would keep every one of them.
      SELECT a.entity_id, e.key,
        CASE e.type WHEN 'true' THEN json('true') WHEN 'false' THEN json('false')
          WHEN 'object' THEN json(e.value) WHEN 'array' THEN json(e.value) ELSE e.value END AS value,
        e.type,
        row_number() OVER (
          PARTITION BY a.entity_id, e.key ORDER BY a.ts DESC, (a.op = 'create') ASC, a.id DESC
        ) AS age
      FROM active AS a, json_each(a.change) AS e
    ), folded AS MATERIALIZED (
      SELECT entity_id, max(op = 'delete') AS is_deleted, coalesce((
          SELECT json_group_object(s.key, CASE WHEN s.type IN ('true', 'false', 'object', 'array') THEN json(s.value) ELSE s.value END)
          FROM sets AS s WHERE s.entity_id = active.entity_id AND s.age = 1
        ), '{}') AS change
      FROM active GROUP BY entity_id
    ), created AS (
      SELECT * FROM (
        SELECT entity_id, change, row_number() OVER (PARTITION BY entity_id ORDER BY ts DESC, id DESC) AS age
        FROM active WHERE op = 'create' AND is_new
      ) WHERE age = 1
    )
    SELECT t.${id}, ${list(own.map((name) => sql`t.${sql.ref(name)}`))},
      ${list(columns.map((name) => overlaid(name, sql`t.${sql.ref(name)}`)))},
      o.entity_id IS NOT NULL AS optimistic
    FROM ${sql.table(table)} AS t LEFT JOIN folded AS o ON o.entity_id = t.${id}
    WHERE ${faults.ignoresDeletes === true ? sql`TRUE` : sql`o.is_deleted IS NOT TRUE`}
    UNION ALL
    SELECT c.entity_id, ${list(own.map((name) => (name === (descriptor.deletedColumn?.name ?? 'deleted_at') ? sql`NULL AS ${deleted}` : sql`${created(name)} AS ${sql.ref(name)}`)))},
      ${list(columns.map((name) => overlaid(name, sql`c.change ->> ${path(name)}`)))},
      1 AS optimistic
    FROM created AS c JOIN folded AS o ON o.entity_id = c.entity_id
    WHERE o.is_deleted IS NOT TRUE
  )`;
  return { $castTo: <Row>() => ({ as: (alias) => query.$castTo<Row>().as(alias) }) };
}
