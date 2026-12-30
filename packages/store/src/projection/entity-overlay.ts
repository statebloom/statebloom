// Optimism-as-join, generalized over an overlay definition. The overlay rule: every overlaying
// intent for each entity is folded, oldest first, into one jsonb `change` (the newest write to a
// key wins), looked up per base row, where it overrides columns by key presence (an explicit
// JSON null clears), with an `optimistic` flag marking overridden rows; plus a UNION-ed
// insert-overlay branch for not-yet-synced creates (a create is an intent whose `op` is `create`), whose synthesized row the same folded change overlays the same way.
// An overlaying `delete` leaves the entity's row out of both branches. No write overlays after one
// (`appendIntent` refuses it), so its place in the order does not matter.
// Nothing in that rule is entity-specific. This module authors it once over an
// `EntityOverlayDefinition`, so any entity instantiates the overlay by config rather than forking
// the SQL.
//
// Overlay set = the reconciliation rule's overlaying statuses: queued | pending |
// confirmed-before-sync. A confirmed intent keeps overlaying only until its serverRevision has
// synced into the base row (`<base>.<revision> < server_revision`), judged per intent. This
// prevents flicker (invariant I1) during the window between confirm and sync; once base catches up
// the machine GCs the intent and the base takes over seamlessly. (rejected/superseded/abandoned
// never overlay.) This is the in-memory `project` (machine.ts) in SQL, and the two are held
// equivalent.
//
// The base table is referenced through raw SQL (`sql.table` + `sql.ref`) because the table and
// column names are definition-supplied; the intent log (`statebloom_intents`) stays the typed, shared overlay
// source. Callers needing a precisely-typed subquery (the task projections) re-assert the row shape
// at their boundary via `.$castTo` in the thin wrapper.

import { type Kysely, type RawBuilder, sql } from 'kysely';

/** Intent statuses eligible to overlay a base row (the confirmed guard is applied in the fold). */
export const OVERLAY_STATUSES = ['queued', 'pending', 'confirmed'] as const;

/** The columns of the library's `statebloom_intents` table that this file reads through Kysely's types. */
interface OverlayIntentsTable {
  readonly change: unknown;
  readonly created_at: number;
  readonly entity_id: string;
  readonly entity_table: string;
  readonly id: string;
  readonly op: string;
  readonly server_revision: number | null;
  readonly status: string;
}

/** Postgres type a column is cast to when synthesized from a create intent's jsonb `change`. */
export type PgCastType = 'integer' | 'uuid' | 'date' | 'timestamptz' | 'text' | 'double precision';

/** A base column synthesized from a create intent's `change` with an explicit Postgres cast. */
export interface CastColumn {
  readonly name: string;
  readonly pgType: PgCastType;
}

/**
 * The per-entity configuration of the overlay: which table, which columns, and how each is cast.
 * `Passthrough` is the (literal) column-name union whose Postgres casts the
 * definition must carry; the overlayable column set carries no per-column metadata and is supplied
 * (and constrained) at the `optimisticEntity` call instead.
 */
export interface EntityOverlayDefinition<Passthrough extends string> {
  /**
   * The base table whose rows are overlaid, e.g. a `tasks` table. Only the intents emitted with it
   * as their `entityTable` overlay it, so one log can hold the writes of several tables. None of
   * its columns may be of a domain type that is `NOT NULL`; use the constraint on the column
   * instead.
   */
  readonly baseTable: string;
  /**
   * Always-selected soft-delete column: base `<base>.<col>`, synthesized create row is `NULL::pgType`
   * (a fresh optimistic row is never deleted). Default { name: 'deleted_at', pgType: 'timestamptz' }.
   */
  readonly deletedColumn?: CastColumn;
  /** Primary-key column; the intent's `entity_id` IS this id. Default 'id'. */
  readonly idColumn?: string;
  /**
   * Always-selected instant columns: a `timestamptz` the projection compares lexicographically.
   * Both branches are projected to the same canonical ISO-8601 UTC string
   * ('YYYY-MM-DDTHH:MM:SS.mmmZ'): base as `to_char(<base>.<col> AT TIME ZONE 'UTC', …)`, synthesized
   * as the same formatting applied to `(change->>col)::timestamptz`. (Comments: occurred_at.)
   *
   * Correctness requires keeping this separate from `textColumns`. A `timestamptz` put in `textColumns` is
   * projected `::text`, which is wrong twice over: Postgres's timestamptz text output depends on the
   * session time zone (one instant reads '2026-01-01 00:00:00+00'
   * under UTC and '2025-12-31 17:00:00-07' under `Etc/GMT+7`), and it does not match what the create
   * branch emits (`change->>col` passes the client's ISO string through verbatim), so one column
   * would carry two formats. Because ordering on these columns is lexicographic, format rather than
   * time would then decide the order between a synced row and an optimistic one (`' '` 0x20 sorts
   * before `'T'` 0x54).
   *
   * `textColumns` remains correct for a DATE (`::text` is 'YYYY-MM-DD': canonical, chronological
   * and timezone-free) and for a text-typed enum. Use it for those; use this for an instant.
   */
  readonly instantColumns?: ReadonlyArray<string>;
  /** Postgres cast for each requestable passthrough column (synthesized via `(change->>col)::pgType`). */
  readonly passthroughTypes: Readonly<Record<Passthrough, PgCastType>>;
  /**
   * Monotonic version column driving the confirm→sync handoff (invariant I1/I5): a confirmed intent
   * overlays only while `base.<revision> < server_revision`. Any optimistic entity needs one.
   * Default 'revision'.
   */
  readonly revisionColumn?: string;
  /**
   * Always-selected scope/identity columns cast from `change` on insert-overlay. Base reads
   * `<base>.<col>`; a synthesized create row reads `(change->>col)::pgType`. (Tasks: workspace_id,
   * project_id — both uuid.)
   */
  readonly scopeColumns: ReadonlyArray<CastColumn>;
  /**
   * Always-selected text-projected columns: base read as `<base>.<col>::text`, synthesized as
   * `change->>col`. DATE and text-typed identity columns the projection compares lexicographically
   * (Tasks: checkpoint_date). For a `timestamptz`, use `instantColumns` instead — see there.
   */
  readonly textColumns?: ReadonlyArray<string>;
}

/**
 * The canonical wire form for an `instantColumns` column: ISO-8601, UTC, milliseconds, `Z`, byte
 * identical to `JSON.stringify(new Date(...))`, which is the form the application's server sends
 * for these rows and what the client Zod contract coerces. Timezone-free by construction:
 * `AT TIME ZONE 'UTC'` fixes the offset rather than inheriting the session's.
 */
const ISO_UTC_FORMAT = `'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'`;

const DEFAULT_DELETED_COLUMN: CastColumn = { name: 'deleted_at', pgType: 'timestamptz' };

/**
 * A derived `<baseTable>` with the active overlaying intent applied, generalized over `definition`.
 * Selects the id, scope, soft-delete and text identity columns, then for each requested overlay
 * column the folded change's value where it has the key (else the base value), an `optimistic`
 * boolean, and any requested `passthrough` base columns verbatim. Every overlaying intent per entity
 * applies in `created_at` order, so the newest write to each key wins and an earlier in-flight or confirmed
 * field is not reverted by a later write to another field. A create-only intent (no base row yet)
 * is UNION-ed in as a synthesized optimistic row from its `change`, which those same overlaying
 * intents override like a base row. An entity with an overlaying delete has no row. A query folds every
 * overlaying intent in the log once, even when it reads a single row. Use as a subquery:
 * `selectFrom(optimisticEntity(qb, definition, [...]).as('t'))`.
 */
export function optimisticEntity<DB, Overlayable extends string, Passthrough extends string>(
  qb: Kysely<DB>,
  definition: EntityOverlayDefinition<Passthrough>,
  columns: ReadonlyArray<Overlayable>,
  passthrough: ReadonlyArray<Passthrough> = []
) {
  const idColumn = definition.idColumn ?? 'id';
  const revisionColumn = definition.revisionColumn ?? 'revision';
  const deletedColumn = definition.deletedColumn ?? DEFAULT_DELETED_COLUMN;
  const textColumns = definition.textColumns ?? [];
  const instantColumns = definition.instantColumns ?? [];

  // The overlay is authored typed against only the library's `statebloom_intents` log (the base table is
  // reached purely through raw SQL; see the file header). The library creates that table, so it is
  // there whatever the caller's `DB` lists. Narrowing to it also gives the returned query a stable,
  // DB-independent type (without this, the generic `DB` propagates through Kysely's builder types
  // and collapses the inferred return type, breaking `.$castTo` at every call site).
  const kb = qb as unknown as Kysely<{ statebloom_intents: OverlayIntentsTable }>;

  // An intent's `entity_id` (text) as the type of the base table's id column, so the comparison can
  // use that table's index and the synthesized row's id has the type of a stored one. SQL cannot
  // name the type of a column in a cast, but a row of the table has it.
  const asBaseId = (entityId: RawBuilder<unknown>) =>
    sql`(jsonb_populate_record(NULL::${sql.table(definition.baseTable)}, jsonb_build_object(${sql.lit(idColumn)}, ${entityId}))).${sql.ref(idColumn)}`;

  // Every overlaying intent, folded oldest-first into one jsonb `change` per entity
  // (`jsonb_object_agg … ORDER BY` keeps the last value per key, so the newest write wins), then
  // into one object keyed by entity id, in which `entity` is looked up. The order is the
  // machine's: `appendIntent` keeps `createdAt` strictly increasing, so only rows written some other way have
  // tied timestamps and reach the tiebreaks (a create first, then id).
  //
  // `o.change` is NULL when no intent overlays the entity, and `{}` when one does without setting a
  // key: an empty `change`, or a non-object one, which `->>` could not read either. That is what
  // flags a row optimistic. It is a JSON null when one of them is a delete, and `isKept` then drops the
  // row. The confirmed test is the per-intent handoff: a confirmed intent overlays while the base is
  // behind it, or while there is no base row (I1).
  //
  // The innermost SELECT must not refer to `entity`. Postgres then runs it at most once per branch,
  // whatever it estimates. Joining a grouped subquery instead is only as good as the estimate: on a
  // store that never ran ANALYZE, Postgres repeats the whole aggregate for every base row.
  // `OFFSET 0` stops it from copying the lookup, and the fold with it, into every column that
  // reads `o.change`.
  const overlayStatuses = sql.join(OVERLAY_STATUSES.map((status) => sql.lit(status)));
  const layered = (entity: RawBuilder<unknown>) => sql<{ change: unknown }>`
    LATERAL (
      SELECT (
        SELECT jsonb_object_agg(f.entity_id,
          CASE WHEN f.deleted THEN 'null'::jsonb ELSE coalesce(f.change, '{}'::jsonb) END)
        FROM (
          SELECT i.entity_id,
            bool_or(i.op = 'delete') AS deleted,
            jsonb_object_agg(e.key, e.value ORDER BY i.created_at, (i.op = 'create') DESC, i.id)
              FILTER (WHERE e.key IS NOT NULL) AS change
          FROM statebloom_intents AS i
          LEFT JOIN ${sql.table(definition.baseTable)} AS b
            ON b.${sql.ref(idColumn)} = ${asBaseId(sql`i.entity_id`)}
          LEFT JOIN LATERAL jsonb_each(
            CASE WHEN jsonb_typeof(i.change) = 'object' THEN i.change ELSE '{}'::jsonb END
          ) AS e ON TRUE
          WHERE i.entity_table = ${sql.lit(definition.baseTable)}
            AND i.status IN (${overlayStatuses})
            AND (i.status <> 'confirmed'
              OR b.${sql.ref(idColumn)} IS NULL
              OR b.${sql.ref(revisionColumn)} < i.server_revision)
          GROUP BY i.entity_id
        ) AS f
      ) -> ${entity}::text AS change
      OFFSET 0
    )
  `;

  const isKept = sql<boolean>`o.change IS DISTINCT FROM 'null'::jsonb`;

  // Branch A: base rows, each with its folded overlaying intents (update overlay).
  const overlaid = kb
    .selectFrom(sql.table(definition.baseTable).as('t'))
    .crossJoin(layered(sql`t.${sql.ref(idColumn)}`).as('o'))
    .where(isKept)
    .select([
      sql`t.${sql.ref(idColumn)}`.as(idColumn),
      ...definition.scopeColumns.map((c) => sql`t.${sql.ref(c.name)}`.as(c.name)),
      sql`t.${sql.ref(deletedColumn.name)}`.as(deletedColumn.name),
      ...textColumns.map((name) => sql<string | null>`t.${sql.ref(name)}::text`.as(name)),
      ...instantColumns.map((name) =>
        sql<
          string | null
        >`to_char(t.${sql.ref(name)} AT TIME ZONE 'UTC', ${sql.raw(ISO_UTC_FORMAT)})`.as(name)
      ),
      ...columns.map((col) =>
        // Key presence, not COALESCE: `->>` maps a JSON null to SQL NULL, which COALESCE
        // would replace with the base value, hiding an optimistic clear-to-null. The base column is
        // cast to text (the overlay's output type) so a non-text column does not break the CASE.
        sql<
          string | null
        >`CASE WHEN jsonb_exists(o.change, ${sql.lit(col)}) THEN o.change->>${sql.lit(col)} ELSE t.${sql.ref(col)}::text END`.as(
          col
        )
      ),
      ...passthrough.map((col) => sql`t.${sql.ref(col)}`.as(col)),
      sql<boolean>`(o.change IS NOT NULL)`.as('optimistic'),
    ]);

  // The most-recent create intent per not-yet-synced entity. Restricted to creates (a partial
  // pre-sync edit's `change` lacks identity columns) whose `entity_id` has no base row yet; the
  // moment the authoritative row syncs this set drops the intent and branch A takes over. A create
  // is known by its `op`, as in the machine, never by its `audit_label`, which is caller-supplied text. Its
  // `entity_table` says whose create it is, before any of its values is cast to this table's types.
  // "Most recent" is the last in replay order (created_at, then id), the create the machine's `project`
  // stands in for the base.
  const created = kb
    .selectFrom('statebloom_intents as o')
    .select(['o.entity_id', 'o.change', 'o.created_at'])
    .where('o.entity_table', '=', definition.baseTable)
    .where('o.status', 'in', [...OVERLAY_STATUSES])
    .where('o.op', '=', 'create')
    .where(
      sql<boolean>`NOT EXISTS (SELECT 1 FROM ${sql.table(definition.baseTable)} AS b WHERE b.${sql.ref(idColumn)} = ${asBaseId(sql`o.entity_id`)})`
    )
    .distinctOn('o.entity_id')
    .orderBy('o.entity_id')
    .orderBy('o.created_at', 'desc')
    .orderBy('o.id', 'desc')
    .as('c');

  // Branch B: synthesize each create-only intent into a row from its `change` (insert-overlay).
  // Column order/types mirror branch A exactly so the UNION ALL type-checks; the two branches are
  // disjoint by the base-row check, so ALL (no dedup) is correct and cheaper. The create stands in
  // for the base row: the same folded overlaying intents `o` branch A uses overlay the
  // create's `change` on the overlayable columns, so edits made before the create syncs show on
  // the row. `o` is the create itself until such an edit exists, and with no base row a confirmed
  // edit overlays until the entity syncs (I1).
  const inserted = kb
    .selectFrom(created)
    .crossJoin(layered(sql`c.entity_id`).as('o'))
    .where(isKept)
    .select([
      asBaseId(sql`c.entity_id`).as(idColumn),
      ...definition.scopeColumns.map((c) =>
        sql`(c.change->>${sql.lit(c.name)})::${sql.raw(c.pgType)}`.as(c.name)
      ),
      sql`NULL::${sql.raw(deletedColumn.pgType)}`.as(deletedColumn.name),
      ...textColumns.map((name) => sql<string | null>`c.change->>${sql.lit(name)}`.as(name)),
      // The same formatting, applied to the intent's own string, so branch B cannot emit a second
      // format for the column. The cast is what normalizes whatever the client wrote.
      ...instantColumns.map((name) =>
        sql<
          string | null
        >`to_char((c.change->>${sql.lit(name)})::timestamptz AT TIME ZONE 'UTC', ${sql.raw(ISO_UTC_FORMAT)})`.as(
          name
        )
      ),
      ...columns.map((col) =>
        sql<
          string | null
        >`CASE WHEN jsonb_exists(o.change, ${sql.lit(col)}) THEN o.change->>${sql.lit(col)} ELSE c.change->>${sql.lit(col)} END`.as(
          col
        )
      ),
      ...passthrough.map((col) =>
        sql`(c.change->>${sql.lit(col)})::${sql.raw(definition.passthroughTypes[col])}`.as(col)
      ),
      sql<boolean>`TRUE`.as('optimistic'),
    ]);

  return overlaid.unionAll(inserted);
}
