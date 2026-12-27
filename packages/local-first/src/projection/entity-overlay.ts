// Optimism-as-join, generalized over an entity descriptor. The overlay rule: every overlaying
// intent for each entity is folded, oldest first, into one jsonb `change` (the newest write to a
// key wins), looked up per base row, where it overrides columns by key presence (an explicit
// JSON null clears), with an `optimistic` flag marking overridden rows; plus a UNION-ed
// insert-overlay branch for not-yet-synced creates (a create is an intent at
// `expected_revision = 0`), whose synthesized row the same folded change overlays the same way.
// Nothing in that rule is entity-specific. This module authors it once over an
// `EntityOverlayDescriptor`, so any entity instantiates the overlay by config rather than forking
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
// column names are descriptor-supplied; the intent log (`intents`) stays the typed, shared overlay
// source. Callers needing a precisely-typed subquery (the task projections) re-assert the row shape
// at their boundary via `.$castTo` in the thin wrapper.

import { type Kysely, type RawBuilder, sql } from 'kysely';

/** Intent statuses eligible to overlay a base row (the confirmed guard is applied in the fold). */
export const OVERLAY_STATUSES = ['queued', 'pending', 'confirmed'] as const;

/**
 * The minimal `intents` row shape `optimisticEntity` type-checks its typed Kysely queries against:
 * the only structural requirement this module places on the caller's DB type. Every other table it
 * touches (the descriptor's `baseTable`) is referenced through raw SQL (`sql.table`/`sql.ref`, see
 * the file header), bypassing Kysely's typed `selectFrom`, so no app table type is needed. Not the
 * app schema's client `IntentClient`: a kernel-native shape scoped to exactly the columns this file
 * reads, so the app-agnostic kernel never imports an app schema package. A consumer's DB `intents`
 * row need only be assignable to this (it may carry more columns).
 */
export interface OverlayIntentsTable {
  /** Read only for a descriptor with `sharedLog`. */
  readonly audit_label?: string;
  readonly change: unknown;
  readonly entity_id: string;
  readonly expected_revision: number;
  readonly id: string;
  readonly server_revision: number | null;
  readonly status: string;
  readonly ts: number;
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
 * descriptor must carry; the overlayable column set carries no per-column metadata and is supplied
 * (and constrained) at the `optimisticEntity` call instead.
 */
export interface EntityOverlayDescriptor<Passthrough extends string> {
  /** The base table whose rows are overlaid, e.g. a `tasks` table. */
  readonly baseTable: string;
  /**
   * Audit label of this entity's create intents. Metadata for the consumer (which entity an intent
   * belongs to, which request it becomes); the overlay reads it only with `sharedLog`. A create is
   * recognized by `expected_revision = 0`, the machine's `BASELESS_REVISION`.
   */
  readonly createAuditLabel: string;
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
   * session time zone (measured against PGlite 0.5.2, one instant reads '2026-01-01 00:00:00+00'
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
   * Set it when the `intents` log also holds the creates of another overlaid table. A create has no
   * base row yet, in this table or any other, so nothing but its label says which table it is for.
   * With `sharedLog`, only a create labelled `createAuditLabel` shows as a row of this table;
   * without it every create in the log does. Every create of the entity must then carry that one
   * label, as for `SyncBackSinkOptions.createAuditLabel`. Edits need no particular label: they join
   * a row by its id.
   */
  readonly sharedLog?: true;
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
 * A derived `<baseTable>` with the active overlaying intent applied, generalized over `descriptor`.
 * Selects the id, scope, soft-delete and text identity columns, then for each requested overlay
 * column the folded change's value where it has the key (else the base value), an `optimistic`
 * boolean, and any requested `passthrough` base columns verbatim. Every overlaying intent per entity
 * applies in `ts` order, so the newest write to each key wins and an earlier in-flight or confirmed
 * field is not reverted by a later write to another field. A create-only intent (no base row yet)
 * is UNION-ed in as a synthesized optimistic row from its `change`, which those same overlaying
 * intents override like a base row. A query folds every overlaying intent in the log once, even when
 * it reads a single row. Use as a subquery:
 * `selectFrom(optimisticEntity(qb, descriptor, [...]).as('t'))`.
 */
export function optimisticEntity<
  DB extends { intents: OverlayIntentsTable },
  Overlayable extends string,
  Passthrough extends string,
>(
  qb: Kysely<DB>,
  descriptor: EntityOverlayDescriptor<Passthrough>,
  columns: ReadonlyArray<Overlayable>,
  passthrough: ReadonlyArray<Passthrough> = []
) {
  const idColumn = descriptor.idColumn ?? 'id';
  const revisionColumn = descriptor.revisionColumn ?? 'revision';
  const deletedColumn = descriptor.deletedColumn ?? DEFAULT_DELETED_COLUMN;
  const textColumns = descriptor.textColumns ?? [];
  const instantColumns = descriptor.instantColumns ?? [];

  // The overlay is authored typed against only the shared `intents` log (the base table is reached
  // purely through raw SQL; see the file header). Narrow the caller's `Kysely<DB>` to that single
  // known table for the query body: `DB extends { intents: OverlayIntentsTable }` guarantees the
  // read is sound, and it gives the returned query a stable, DB-independent type (without this, the
  // generic `DB` propagates through Kysely's builder types and collapses the inferred return type,
  // breaking `.$castTo` at every call site).
  const kb = qb as unknown as Kysely<{ intents: OverlayIntentsTable }>;

  // Every overlaying intent, folded oldest-first into one jsonb `change` per entity
  // (`jsonb_object_agg … ORDER BY` keeps the last value per key, so the newest write wins), then
  // into one object keyed by entity id, in which `entity` is looked up. The order is the store's
  // replay order (`store.ts` `LOG_ORDER`: ts, a create first, then id), so a reloaded machine folds
  // the same intents in the same order; `createIntent` keeps `ts` strictly increasing, so only rows
  // persisted with tied timestamps reach the tiebreaks.
  //
  // `o.change` is NULL when no intent overlays the entity, and `{}` when one does without setting a
  // key: an empty `change`, or a non-object one, which `->>` could not read either. That is what
  // flags a row optimistic. The confirmed test is the per-intent handoff: a confirmed intent
  // overlays while the base is behind it, or while there is no base row (I1).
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
        SELECT jsonb_object_agg(f.entity_id::text, coalesce(f.change, '{}'::jsonb))
        FROM (
          SELECT i.entity_id,
            jsonb_object_agg(e.key, e.value ORDER BY i.ts, (i.expected_revision = 0) DESC, i.id)
              FILTER (WHERE e.key IS NOT NULL) AS change
          FROM intents AS i
          LEFT JOIN ${sql.table(descriptor.baseTable)} AS b ON b.${sql.ref(idColumn)} = i.entity_id
          LEFT JOIN LATERAL jsonb_each(
            CASE WHEN jsonb_typeof(i.change) = 'object' THEN i.change ELSE '{}'::jsonb END
          ) AS e ON TRUE
          WHERE i.status IN (${overlayStatuses})
            AND (i.status <> 'confirmed'
              OR b.${sql.ref(idColumn)} IS NULL
              OR b.${sql.ref(revisionColumn)} < i.server_revision)
          GROUP BY i.entity_id
        ) AS f
      ) -> ${entity}::text AS change
      OFFSET 0
    )
  `;

  // Branch A: base rows, each with its folded overlaying intents (update overlay).
  const overlaid = kb
    .selectFrom(sql.table(descriptor.baseTable).as('t'))
    .crossJoin(layered(sql`t.${sql.ref(idColumn)}`).as('o'))
    .select([
      sql`t.${sql.ref(idColumn)}`.as(idColumn),
      ...descriptor.scopeColumns.map((c) => sql`t.${sql.ref(c.name)}`.as(c.name)),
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
  // is `expected_revision = 0`, the machine's `BASELESS_REVISION` and the revision the write path
  // holds later writes behind. `audit_label` is caller-supplied text, so it never decides what a
  // create is, which would let the two engines disagree; in a log other tables share, it decides
  // whose create it is, before any of its values is cast to this table's types. "Most recent" is the
  // last in replay order (ts, then id), the create the machine's `project` stands in for the base.
  const created = kb
    .selectFrom('intents as o')
    .select(['o.entity_id', 'o.change', 'o.ts'])
    .where('o.status', 'in', [...OVERLAY_STATUSES])
    .where('o.expected_revision', '=', 0)
    .$if(descriptor.sharedLog === true, (qb) =>
      qb.where('o.audit_label', '=', descriptor.createAuditLabel)
    )
    .where(
      sql<boolean>`NOT EXISTS (SELECT 1 FROM ${sql.table(descriptor.baseTable)} AS b WHERE b.${sql.ref(idColumn)} = o.entity_id)`
    )
    .distinctOn('o.entity_id')
    .orderBy('o.entity_id')
    .orderBy('o.ts', 'desc')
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
    .select([
      sql`c.entity_id`.as(idColumn),
      ...descriptor.scopeColumns.map((c) =>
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
        sql`(c.change->>${sql.lit(col)})::${sql.raw(descriptor.passthroughTypes[col])}`.as(col)
      ),
      sql<boolean>`TRUE`.as('optimistic'),
    ]);

  return overlaid.unionAll(inserted);
}
