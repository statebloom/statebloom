// The write-path reconciliation core. A pure, immutable model of the intent lifecycle and the
// reconciliation rule: no DOM, no DB, no postMessage. It upholds six invariants (no-flicker,
// no-lost-update, rollback, conflict-surfaced, handoff, determinism), each covered by
// machine.test.ts.
//
// Functional core, imperative shell: every operation is a pure `(log, …) => log` transition
// returning a new IntentLog; the shell (PGlite persistence, sync events) lives at the edges.
// Lifecycle: queued → pending → confirmed | rejected | superseded | abandoned. The intent
// `change` is a partial overlay of the target row's value `V`; `Intent<Partial<V>>` is the
// boundary contract from @statebloom/boundaries.

import type { EntityId, IntentId } from '@statebloom/core';
import type { Intent, IntentOp } from '@statebloom/boundaries';
import { entityKey, rowKey } from '../id-key.js';

/** A synced authoritative entity snapshot the optimistic log overlays. */
export interface BaseRow<V> {
  readonly revision: number;
  readonly value: V;
}

/**
 * The server's verdict on a submitted (pending) intent. `retry` is a distinct outcome from
 * `reject`: the server has not said whether it applied the write (it is shedding load, or failed while
 * it handled it), so the intent must not revert, only requeue for a later replay under its id. `rateLimited` says that the server
 * would answer any other write the same way until `retryAfterMs` is over, so the coordinator sends
 * nothing until then; without it, only this write waits. A `retryAfterMs` below 1, above 2^31 - 1 or
 * `NaN` is waited as `DEFAULT_RETRY_AFTER_MS`, 2 s.
 *
 * An `ack`'s `serverRevision` is the revision the intent confirms at. `rebaseSiblings` says whether
 * it is proven to be the revision this intent's own write produced, which on a replay is not the
 * row's current revision. `true`: queued writes to the same entity that were made against the
 * revision this write replaced are rebased onto it (see `rebaseOnAck`), and so is such a later edit
 * while the write still overlays (`rebaseOnOwnConfirmed`).
 * `false` (an ack that cannot prove it, such as a response carrying only the row's current
 * revision): the intent confirms, and the other writes keep their `expectedRevision`, so one sent
 * after this write advanced the row comes back as a conflict.
 */
export type ServerResult<V> =
  | { readonly kind: 'ack'; readonly rebaseSiblings: boolean; readonly serverRevision: number }
  | { readonly kind: 'reject' }
  | { readonly kind: 'conflict'; readonly serverRevision: number; readonly serverValue: V }
  | { readonly kind: 'retry'; readonly rateLimited?: true; readonly retryAfterMs: number };

/**
 * A surfaced conflict (invariant I4): a pending intent's `expectedRevision` no longer matched the
 * authoritative revision, so the change was not silently applied; it is recorded here for the
 * ConflictResolver. Also an edit or a delete of a row whose create was refused or dropped, when the server
 * has another row with its id: it was never sent, and `serverValue` is that row.
 */
export interface IntentConflict<V> {
  /** The optimistic delta the rejected intent tried to apply (for field-level diffing). Empty for a delete. */
  readonly change: Partial<V>;
  readonly entityId: EntityId;
  readonly entityTable: string;
  readonly expectedRevision: number;
  readonly intentId: IntentId;
  /** What the write does: a `delete` made again needs it, since its `change` is empty. */
  readonly op: IntentOp;
  readonly serverRevision: number;
  readonly serverValue: V;
}

/**
 * A recorded plain reject: a pending intent the server refused with a non-409 status
 * (400/422), so its optimistic overlay stops applying and the projected value reverts to base.
 * Unlike a 409 (which records an {@link IntentConflict} with the authoritative snapshot for the
 * resolver), a plain reject carries no server snapshot; it is recorded here so the revert is
 * observable (a calm "a change was rejected and reverted" notice), never silent.
 */
export interface IntentReject<V> {
  /** Semantic label of the refused write, e.g. `task.status.update`; names *what* was reverted. */
  readonly auditLabel: string;
  /** The optimistic delta the rejected intent tried to apply. Empty for a delete. */
  readonly change: Partial<V>;
  readonly entityId: EntityId;
  readonly entityTable: string;
  readonly intentId: IntentId;
  /** What the write does: a `delete` made again needs it, since its `change` is empty. */
  readonly op: IntentOp;
}

/**
 * The append-only intent log over a synced base, plus any surfaced conflicts (409s) and plain
 * rejects (non-409s). Immutable.
 *
 * An entity is a table and an id: two tables may hold the same id. `base` is keyed by the `rowKey`
 * of both, in which every spelling of a UUID is one id.
 */
export interface IntentLog<V extends object> {
  readonly base: ReadonlyMap<string, SyncBaseRow<V>>;
  readonly conflicts: ReadonlyArray<IntentConflict<V>>;
  readonly intents: ReadonlyArray<Intent<Partial<V>>>;
  readonly rejects: ReadonlyArray<IntentReject<V>>;
}

/** The reconciled value of an entity: base, optionally overlaid by its overlaying intents. */
export interface ProjectedEntity<V> {
  /** True iff an in-flight (or confirmed-but-not-yet-synced) intent is overlaying base. */
  readonly optimistic: boolean;
  readonly revision: number;
  readonly value: V;
}

/**
 * Fields needed to append a new intent. `id`/`createdAt` are caller-assigned; `appendIntent` keeps `createdAt`
 * strictly increasing per log, so a `createdAt` at or before the newest one is stored bumped.
 */
export interface NewIntent<V extends object, Table extends string = string> {
  readonly auditLabel: string;
  /** The fields the write sets. `{}` for a `delete`. */
  readonly change: Partial<V>;
  /**
   * The `intentId` of the listed conflict this write answers: the user chose to keep the own change over the
   * server's row. Give it with the conflict's `serverRevision` as `expectedRevision`, before the conflict is
   * cleared. Without it the coordinator cannot tell the choice from a late save of the same form, and lists the
   * write again when it needs a row whose create was refused or dropped. An id that is not that of a listed
   * conflict of the entity at that revision counts for nothing. Not part of the persisted record, and
   * `createLocalStore`, which holds no write back, does not read it.
   */
  readonly conflictIntentId?: IntentId;
  readonly createdAt: number;
  readonly entityId: EntityId;
  /** The table the entity's row belongs to, by the name Postgres stores. */
  readonly entityTable: Table;
  /**
   * The revision of the row the write was made on: 0 for a `create`, 1 or more for an `update` or a
   * `delete`.
   */
  readonly expectedRevision: number;
  readonly id: IntentId;
  /**
   * Whether the write makes the entity's row, changes it or deletes it. The overlay shows a `create` as a
   * row of its own until the server's row arrives, the writes made after it wait for its answer, and
   * `createHttpIntentSubmitPort` sends it as a POST. A `delete` hides the row at once, until the server
   * refuses it, and is the last write to its entity: `appendIntent` refuses another one while it hides the
   * row.
   */
  readonly op: IntentOp;
  /**
   * Encoded trace context (`encodeTraceContext`) of the action that made this intent, when it was
   * traced. The coordinator keeps it in memory for the intent's life so the submit joins that trace.
   * Not part of the persisted record.
   */
  readonly trace?: string;
}

/** Base rows to seed a log with: by table, then by raw entity id. */
export type SeedRows<V> = Readonly<Record<string, Readonly<Record<string, BaseRow<V>>>>>;

/** An empty log, optionally seeded with base rows. A row given twice, its UUID spelled in two ways, throws. */
export function createLog<V extends object>(initialBase: SeedRows<V> = {}): IntentLog<V> {
  const base = new Map<string, SyncBaseRow<V>>();
  for (const [entityTable, rows] of Object.entries(initialBase)) {
    for (const [rawId, { revision, value }] of Object.entries(rows)) {
      const entityId = rawId as EntityId;
      assertStoredRevision(entityId, revision);
      const key = rowKey(entityTable, entityId);
      if (base.has(key)) throw new Error(`base row for ${entityId} has two spellings`);
      base.set(key, Object.freeze({ entityId, entityTable, revision, value }));
    }
  }
  return { base, intents: [], conflicts: [], rejects: [] };
}

/**
 * Revisions start at {@link FIRST_STORED_REVISION}; 0 means "no row yet" and is what a create expects.
 * An edit of a base row below that could not say which row it was made on, so the row is refused rather
 * than shifted.
 */
function assertStoredRevision(entityId: EntityId, revision: number): void {
  if (!(revision >= FIRST_STORED_REVISION)) {
    throw new Error(
      `base row for ${entityId} has revision ${revision}: revisions start at ${FIRST_STORED_REVISION}, 0 means no row yet`
    );
  }
}

/**
 * The `expectedRevision` of a create: "no row exists yet". No stored row carries it (revisions start at
 * {@link FIRST_STORED_REVISION}). What makes an intent a create is its `op`; `appendIntent` refuses one
 * whose revision contradicts it.
 */
const BASELESS_REVISION = 0;

/**
 * The revision `project` reports for an entity with no synced base: the revision its create
 * will store. Never {@link BASELESS_REVISION}: an edit pinned at the projected revision of a create
 * that has not synced yet is an update of that row, and an update cannot expect that there is none.
 */
const FIRST_STORED_REVISION = 1;

/**
 * An insert the server has not acknowledged yet: a `create` that is still queued or in flight.
 * Until it confirms, a later write to the entity has no row of this client to land on: it must neither
 * replace the insert nor be sent ahead of it (see `supersededBy`, `awaitsInsert`). A synced row changes
 * nothing: it may be one that another client made with the same id, and only the server's answer tells.
 */
export function isUnackedInsert(it: Intent<unknown>): boolean {
  return it.op === 'create' && (it.status === 'queued' || it.status === 'pending');
}

/**
 * The ids of intents in `log.intents` that a new intent `op` for the entity `key` names, writing
 * `change`, would supersede: a `queued` intent the submit port has
 * never been handed, for the same entity, whose every written key the new change overwrites. A
 * queued intent that was handed to the port before (requeued after a transport failure or a `retry`
 * verdict, see `requeue`) is never superseded: the
 * server may already have applied it, and only replaying its `intent_id` lets the server's
 * idempotency answer for it. The new intent queues behind it instead. A queued intent that
 * writes a key the new change does not is not superseded (dropping it would silently lose that
 * field's edit, I2), so both stay queued and are sent in order. They are never merged: each keeps
 * its own `expectedRevision`, so an older write made against a revision a foreign write has since
 * moved past still surfaces that conflict (I4) instead of riding on the newer intent's revision. An
 * omitted `change` overwrites everything, i.e. supersedes every queued intent.
 *
 * Exception: an unacknowledged insert is never superseded by an update. That update is a write to
 * the row the insert creates, so it queues behind the insert instead of replacing it; superseding
 * it would leave the update to PATCH an entity that was never created. An insert
 * (`op` `'create'`) is a whole-row write and replaces a queued insert, whatever that one writes. An update made
 * before it was made on another insert, which was replaced or could not be stored: one that writes a key the
 * new insert does not stays, and is sent after it (`awaitsInsert`). Among updates to the same
 * keys, the last writer wins. A delete, whose `change` is empty, writes no key, so the edits made before
 * it are sent before it: if the server refuses the delete, the row returns with them. Shared by
 * `appendIntent` (which marks these `superseded` in the returned log) and the coordinator's `emit`
 * (which persists these as `superseded` with the new intent) so the supersede rule has exactly one
 * definition and the in-memory transition and the stored log cannot drift apart.
 */
export function supersededBy<V extends object>(
  log: IntentLog<V>,
  key: string,
  op: IntentOp,
  change?: Partial<V>
): ReadonlyArray<IntentId> {
  const replacesInsert = op === 'create';
  const overwrites = (it: Intent<Partial<V>>): boolean =>
    (replacesInsert && it.op === 'create') ||
    change === undefined ||
    Object.keys(it.change).every((key) => Object.hasOwn(change, key));
  return log.intents
    .filter(
      (it) =>
        entityKey(it) === key &&
        it.status === 'queued' &&
        !sentIntents.has(it) &&
        (replacesInsert || !isUnackedInsert(it)) &&
        overwrites(it)
    )
    .map((it) => it.id);
}

/**
 * True iff `intentId` is a write queued behind an unacknowledged insert of its entity: an
 * intent that still has to create the row this one writes to. It is an earlier one in the log, or for an
 * update or a delete also a later one, when the insert it was made on is gone (see `supersededBy`). Such an intent is
 * held: `submit` leaves it queued and the coordinator's flush skips it, until the insert confirms
 * (an ack that proves its revision rebases the held write onto it, see `rebaseOnAck`) or
 * fails (`applyServerResult` then rejects the held write, recorded). Never sent first, never lost.
 */
export function awaitsInsert<V extends object>(log: IntentLog<V>, intentId: IntentId): boolean {
  const index = log.intents.findIndex((it) => it.id === intentId);
  const target = log.intents[index];
  if (target === undefined) return false;
  const key = entityKey(target);
  // One the submit port was handed goes first, as it did then: the later insert waits for its answer.
  const isFirst = target.op === 'create' || sentIntents.has(target);
  return (isFirst ? log.intents.slice(0, index) : log.intents).some(
    (it) => entityKey(it) === key && isUnackedInsert(it)
  );
}

/**
 * True iff `intentId` is a queued write whose entity already has another write in flight:
 * a `pending` intent the server has not answered yet. Both carry the revision the client last saw,
 * so sending this one now makes whichever lands second 409 against the client's own first write.
 * Such an intent is held like one behind an unacknowledged insert: `submit` leaves it queued and the
 * coordinator's flush skips it, until the in-flight write settles (an ack that proves the revision
 * that write produced rebases it onto it, see `rebaseOnAck`). One write per entity on the wire at a
 * time.
 */
export function awaitsInFlight<V extends object>(log: IntentLog<V>, intentId: IntentId): boolean {
  const target = log.intents.find((it) => it.id === intentId);
  if (target === undefined) return false;
  const key = entityKey(target);
  return log.intents.some(
    (it) => it.id !== intentId && it.status === 'pending' && entityKey(it) === key
  );
}

/**
 * Append a new queued intent. Any prior *never-submitted* intent (queued, never handed to the
 * submit port) for the same entity whose keys this change fully overwrites is superseded: last
 * writer wins, but the superseded intent keeps a terminal status rather than vanishing (invariant
 * I2: no lost update).
 * A queued intent writing a key this change does not stays queued. An unacknowledged insert is
 * superseded only by another insert (see `supersededBy`). The stored `expectedRevision` is rebased
 * onto the entity's own confirmed write that still overlays (see `rebaseOnOwnConfirmed`). A create
 * rebased that way is stored as an update, since the row it would make is there.
 *
 * Throws, changing nothing, for a write whose fields contradict each other (`assertOp`), a create of a
 * row that is there, and any write to an entity whose row a delete still hides. The user cannot see that
 * row, and a write queued behind the delete could only be refused. Once the server refuses the delete the
 * row takes writes again.
 *
 * The stored `createdAt` is strictly increasing across the log: a `createdAt` at or before the newest
 * intent's is bumped to one millisecond past it. Two writes in the same millisecond otherwise tie,
 * and neither the SQL overlay (`entity-overlay.ts`) nor the stored log
 * has a sequence column to recover append order from, so the overlay folds a tie by id. With
 * `createdAt` strictly increasing, log order, `createdAt` order and the overlay's order are one order. The
 * bump moves a time by at most the number of same-millisecond writes, in milliseconds.
 */
export function appendIntent<V extends object>(
  log: IntentLog<V>,
  spec: NewIntent<V>
): IntentLog<V> {
  const created = newIntent(log, spec);
  const key = entityKey(created);
  const { intents } = supersede(log, new Set(supersededBy(log, key, spec.op, spec.change)));
  return { ...log, intents: [...intents, created] };
}

/**
 * Append a write that needs a row whose create did not happen: `rejected` from the start, with its notice, so
 * it replaces no other write. The notice is a conflict with `row` when there is one, else a reject. Throws as
 * {@link appendIntent} does. Internal to the kernel, for the coordinator.
 */
export function appendRefused<V extends object>(
  log: IntentLog<V>,
  spec: NewIntent<V>,
  row: BaseRow<V> | undefined
): IntentLog<V> {
  const created = newIntent(log, spec);
  return refuse({ ...log, intents: [...log.intents, created] }, new Map([[created.id, row]]));
}

/** The queued intent `spec` makes in `log`; see {@link appendIntent}. */
function newIntent<V extends object>(log: IntentLog<V>, spec: NewIntent<V>): Intent<Partial<V>> {
  assertOp(spec);
  const key = rowKey(spec.entityTable, spec.entityId);
  if (overlayingIntents(log, key, log.base.get(key)).some((it) => it.op === 'delete')) {
    throw new Error(`intent for ${spec.entityId} writes to a row that is being deleted`);
  }
  if (spec.op === 'create' && log.base.has(key)) {
    throw new Error(
      `intent for ${spec.entityId} is a create of a row that exists: make it an update`
    );
  }
  const expectedRevision = rebaseOnOwnConfirmed(log, key, spec.expectedRevision);
  const newestAt = log.intents.reduce(
    (max, it) => Math.max(max, it.createdAt),
    Number.NEGATIVE_INFINITY
  );
  return Object.freeze({
    id: spec.id,
    entityTable: spec.entityTable,
    entityId: spec.entityId,
    op: spec.op === 'create' && expectedRevision !== BASELESS_REVISION ? 'update' : spec.op,
    change: spec.change,
    expectedRevision,
    auditLabel: spec.auditLabel,
    status: 'queued',
    createdAt: Math.max(spec.createdAt, newestAt + 1),
  });
}

/**
 * Mark the writes `ids`, which {@link supersededBy} selected, as replaced by a later one. Internal to the
 * kernel, for `appendIntent` and the coordinator.
 */
export function supersede<V extends object>(
  log: IntentLog<V>,
  ids: ReadonlySet<IntentId>
): IntentLog<V> {
  if (ids.size === 0) return log;
  const intents = log.intents.map((it) =>
    ids.has(it.id) ? Object.freeze({ ...it, status: 'superseded' as const }) : it
  );
  return { ...log, intents };
}

/**
 * Refuses a write whose `op` and `expectedRevision` say different things, or whose `op` is none: a
 * create at the revision of a row, or an update or a delete of no row. Also a delete with a `change`,
 * which nothing would apply.
 */
function assertOp({ change, entityId, expectedRevision, op }: NewIntent<object>): void {
  const isCreate = expectedRevision === BASELESS_REVISION;
  if (
    (isCreate ? op !== 'create' : op !== 'update' && op !== 'delete') ||
    !(expectedRevision >= BASELESS_REVISION)
  ) {
    throw new Error(
      `intent for ${entityId} has op ${op} and expectedRevision ${expectedRevision}: a create expects 0, an update or a delete the revision of its row, 1 or more`
    );
  }
  if (op === 'delete' && Object.keys(change).length > 0) {
    throw new Error(`intent for ${entityId} is a delete with a change: give it {}`);
  }
}

/**
 * Mark a queued intent as submitted (queued → pending). No-op otherwise, and for an intent held
 * behind its entity's unacknowledged insert (see `awaitsInsert`) or behind another write to its
 * entity still in flight (see `awaitsInFlight`). An intent sent on an earlier attempt keeps its
 * sent mark.
 */
export function submit<V extends object>(log: IntentLog<V>, intentId: IntentId): IntentLog<V> {
  if (awaitsInsert(log, intentId) || awaitsInFlight(log, intentId)) return log;
  return transition(log, intentId, (it) =>
    it.status === 'queued'
      ? carrySent(it, Object.freeze({ ...it, status: 'pending' as const }))
      : it
  );
}

/**
 * Revert a submitted intent (pending → queued) so a later flush re-submits it. Used when the
 * transport fails rather than the server rejecting: the write is not lost, it waits for a retry attempt. The submit port was handed it, so
 * the server may have applied it: the requeued intent is marked sent, and a later write never
 * supersedes it (see `supersededBy`). No-op once terminal.
 */
export function requeue<V extends object>(log: IntentLog<V>, intentId: IntentId): IntentLog<V> {
  return transition(log, intentId, (it) => (it.status === 'pending' ? sentCopy(it) : it));
}

/** The notice of the write `it`. */
export function rejectOf<V extends object>(it: Intent<Partial<V>>): IntentReject<V> {
  return Object.freeze({
    intentId: it.id,
    entityTable: it.entityTable,
    entityId: it.entityId,
    op: it.op,
    change: it.change,
    auditLabel: it.auditLabel,
  });
}

/** The conflict of the write `it` with `row`, the server's. */
function conflictOf<V extends object>(
  it: Intent<Partial<V>>,
  row: BaseRow<V>
): IntentConflict<V> {
  return Object.freeze({
    intentId: it.id,
    entityTable: it.entityTable,
    entityId: it.entityId,
    op: it.op,
    change: it.change,
    expectedRevision: it.expectedRevision,
    serverRevision: row.revision,
    serverValue: row.value,
  });
}

/** Writes to refuse, each with the server's row to list it with as a conflict, or undefined for a reject. */
export type RefusedWrites<V> = ReadonlyMap<IntentId, BaseRow<V> | undefined>;

/**
 * Refuse the queued writes among `refused`, each with its notice, for a row that was never made. Internal to the
 * kernel, for the coordinator.
 */
export function refuse<V extends object>(
  log: IntentLog<V>,
  refused: RefusedWrites<V>
): IntentLog<V> {
  const conflicts: IntentConflict<V>[] = [];
  const rejects: IntentReject<V>[] = [];
  const intents = log.intents.map((it) => {
    if (!refused.has(it.id) || it.status !== 'queued') return it;
    const row = refused.get(it.id);
    if (row === undefined) rejects.push(rejectOf(it));
    else conflicts.push(conflictOf(it, row));
    return Object.freeze({ ...it, status: 'rejected' as const });
  });
  if (conflicts.length + rejects.length === 0) return log;
  return {
    base: log.base,
    intents,
    conflicts: conflicts.length === 0 ? log.conflicts : [...log.conflicts, ...conflicts],
    rejects: rejects.length === 0 ? log.rejects : [...log.rejects, ...rejects],
  };
}

/**
 * The server's row that `it` would have changed, a write whose own create was refused or dropped: the newest of
 * the synced one and those of the listed conflicts. Undefined for a create, which would change none, and when
 * the server is not known to have a row with the id.
 */
export function rowInstead<V extends object>(
  log: IntentLog<V>,
  it: Pick<Intent<unknown>, 'entityId' | 'entityTable' | 'op'>
): BaseRow<V> | undefined {
  if (it.op === 'create') return undefined;
  const key = entityKey(it);
  let row: BaseRow<V> | undefined = log.base.get(key);
  for (const conflict of log.conflicts) {
    if (entityKey(conflict) !== key || conflict.serverRevision <= (row?.revision ?? 0)) continue;
    row = { revision: conflict.serverRevision, value: conflict.serverValue };
  }
  return row;
}

/**
 * Whether `it` may have been made on the row of an unanswered insert: an edit or a delete at the revision
 * `project` reports for one. At a later revision it was made on a row the server had.
 */
export function isOnFirstRevision(it: Pick<Intent<unknown>, 'expectedRevision' | 'op'>): boolean {
  return it.op !== 'create' && it.expectedRevision === FIRST_STORED_REVISION;
}

/**
 * Whether `it`, the write at `index` to the entity of the insert at `inserted`, needs the row of that insert:
 * one made after it, and an edit made on an insert it has replaced (see `supersededBy`).
 */
function isOnInsert(it: Intent<unknown>, index: number, inserted: number): boolean {
  return index > inserted || isOnFirstRevision(it);
}

/** The writes to `insert`'s entity that need its row, in log order. */
function writesOn<V extends object>(
  log: IntentLog<V>,
  insert: Intent<Partial<V>>
): ReadonlyArray<Intent<Partial<V>>> {
  const key = entityKey(insert);
  const inserted = log.intents.indexOf(insert);
  return log.intents.filter(
    (it, index) => it !== insert && entityKey(it) === key && isOnInsert(it, index, inserted)
  );
}

/**
 * The writes that need the row `insert` creates, in log order: those to its entity (`isOnInsert`), those
 * that name it as their parent (`parentOf` gives the `rowKey` of a write's parent), and, where one of
 * these is itself a queued insert, those that need its row in turn. If the server refuses `insert`, an
 * insert it has not acknowledged, that row never exists, so none of them may be sent. For the
 * coordinator: it is apart from `applyServerResult` because `createLocalStore` has no parents.
 *
 * `isDropped`: the user drops `insert`, which the server may have applied. An edit of its entity made at a later
 * revision was then made on a row the server has, and is none of them.
 */
export function insertDependents<V extends object>(
  log: IntentLog<V>,
  insert: Intent<Partial<V>>,
  parentOf: (it: Intent<Partial<V>>) => string | undefined,
  isDropped = false
): ReadonlyArray<Intent<Partial<V>>> {
  // Each missing row with the place of its insert. No write comes after a dropped one's, so that
  // `isOnInsert` goes by the revision alone.
  const missing = new Map([
    [entityKey(insert), isDropped ? log.intents.length : log.intents.indexOf(insert)],
  ]);
  const dependents = new Set<Intent<Partial<V>>>();
  let known: number;
  do {
    known = missing.size;
    for (const [index, it] of log.intents.entries()) {
      if (it === insert || dependents.has(it)) continue;
      const key = entityKey(it);
      const parent = parentOf(it);
      const inserted = missing.get(key);
      if (
        (inserted === undefined || !isOnInsert(it, index, inserted)) &&
        (parent === undefined || parent === key || !missing.has(parent))
      ) {
        continue;
      }
      dependents.add(it);
      if (inserted === undefined && it.status === 'queued' && isUnackedInsert(it)) {
        missing.set(key, index);
      }
    }
    // A child may stand before its parent in the log.
  } while (missing.size > known);
  return log.intents.filter((it) => dependents.has(it));
}

/** Give up an intent (queued | pending → abandoned). No-op once terminal. */
export function abandonIntent<V extends object>(
  log: IntentLog<V>,
  intentId: IntentId
): IntentLog<V> {
  return transition(log, intentId, (it) =>
    it.status === 'queued' || it.status === 'pending'
      ? Object.freeze({ ...it, status: 'abandoned' as const })
      : it
  );
}

/**
 * Apply the server's verdict to a pending intent. Acks for superseded/abandoned/terminal
 * intents are ignored (a late ack must not resurrect a discarded intent). A conflict and a
 * reject both end the intent as `rejected`; a conflict additionally records an IntentConflict
 * (I4) so the change is surfaced with its authoritative snapshot, while a plain (non-409) reject
 * records an IntentReject so its revert-to-base is observable rather than silent; neither is
 * silently applied. A `retry` is neither: it reverts pending to queued exactly
 * like `requeue`'s offline/transport-failure path, preserving the optimistic overlay (a queued
 * intent still overlays in `project`) for the coordinator to replay within its bound, and marking it
 * sent the same way (a 408, 502 or 504 can answer a write the server applied). It is handled
 * here separately from the ack/else branch below, so it can never be misclassified as a
 * rejection.
 *
 * An insert the server refuses (reject or conflict) takes the writes queued behind it down with
 * it: the entity was never created, so each of them would only PATCH a missing row, or one that another
 * client made with the same id. Each ends
 * `rejected` with its own IntentReject, or with an IntentConflict when it would have changed such a row
 * (`rowInstead`), so the revert is shown, never silent. `dependentsOf` gives the
 * writes that need the row of a refused intent, of which the queued ones go. A caller passes it when
 * other entities have some (`insertDependents`), or when it has already stored the verdict. Without it they
 * are read from the log: the writes to the entity of an unacknowledged insert that were made on it.
 *
 * `isWaiting` says which writes an ack may rebase (see `rebaseOnAck`): the queued ones, and for the
 * coordinator also those it may have to queue again.
 *
 * An acked delete confirms above the revision it expected, whatever the ack says: a server may report the
 * revision of the row it deleted, and the row must stay hidden until the feed removes it.
 */
export function applyServerResult<V extends object>(
  log: IntentLog<V>,
  intentId: IntentId,
  result: ServerResult<V>,
  dependentsOf: (
    log: IntentLog<V>,
    refused: Intent<Partial<V>>
  ) => ReadonlyArray<Intent<Partial<V>>> = (all, refused) =>
    isUnackedInsert(refused) ? writesOn(all, refused) : [],
  isWaiting: (it: Intent<Partial<V>>) => boolean = (it) => it.status === 'queued'
): IntentLog<V> {
  const target = log.intents.find((it) => it.id === intentId);
  if (!target || target.status !== 'pending') return log;

  if (result.kind === 'retry') {
    const intents = log.intents.map((it) => (it.id === intentId ? sentCopy(it) : it));
    return { ...log, intents };
  }

  const conflicts =
    result.kind === 'conflict'
      ? [
          ...log.conflicts,
          conflictOf(target, { revision: result.serverRevision, value: result.serverValue }),
        ]
      : log.conflicts;
  const rejects = result.kind === 'reject' ? [...log.rejects, rejectOf(target)] : log.rejects;

  const intents = log.intents.map((it) => {
    if (it.id !== intentId) return isWaiting(it) ? rebaseOnAck(it, target, result) : it;
    if (result.kind !== 'ack') return Object.freeze({ ...it, status: 'rejected' as const });
    const confirmed = Object.freeze({
      ...it,
      status: 'confirmed' as const,
      serverRevision:
        it.op === 'delete'
          ? Math.max(result.serverRevision, it.expectedRevision + 1)
          : result.serverRevision,
    });
    if (result.rebaseSiblings) provenRevision.add(confirmed);
    return confirmed;
  });

  const settled = { base: log.base, intents, conflicts, rejects };
  if (result.kind === 'ack') return settled;
  // Held writes behind an insert that will now never exist (see `awaitsInsert`).
  const stranded = dependentsOf(log, target);
  return refuse(settled, new Map(stranded.map((it) => [it.id, rowInstead(settled, it)])));
}

/**
 * Clear a surfaced conflict: drop the IntentConflict and garbage-collect its (already `rejected`)
 * intent so neither lingers. Pure and idempotent: an unknown intentId is a no-op.
 * The user's *decision* (overwrite vs discard) is a separate act: overwrite emits a fresh intent at
 * the server revision before clearing; discard just clears and lets sync bring the latest row.
 * (Distinct from `conflict.ts:describeConflict`, which only *renders* a conflict as a diff view.)
 */
export function clearConflict<V extends object>(
  log: IntentLog<V>,
  intentId: IntentId
): IntentLog<V> {
  const conflicts = log.conflicts.filter((c) => c.intentId !== intentId);
  if (conflicts.length === log.conflicts.length) return log;
  const intents = log.intents.filter((it) => it.id !== intentId);
  return { ...log, intents, conflicts };
}

/**
 * Acknowledge a recorded plain reject, mirroring `clearConflict`: drop the IntentReject and
 * garbage-collect its (already `rejected`) intent so neither lingers. Pure and
 * idempotent: an unknown intentId returns the same log object identity (nothing to persist). The
 * revert to base already happened when the reject was recorded; this is the UI's "I have
 * shown this notice", as `clearConflict` removes a resolved conflict's dead intent.
 */
export function acknowledgeReject<V extends object>(
  log: IntentLog<V>,
  intentId: IntentId
): IntentLog<V> {
  const rejects = log.rejects.filter((r) => r.intentId !== intentId);
  if (rejects.length === log.rejects.length) return log;
  const intents = log.intents.filter((it) => it.id !== intentId);
  return { ...log, intents, rejects };
}

/**
 * Sync the authoritative base for an entity, then garbage-collect any confirmed intent whose
 * change is now reflected in base (`serverRevision <= revision`). This is the handoff (I5):
 * optimism keeps overlaying until the real value arrives, then lets go seamlessly.
 */
export function syncBase<V extends object>(
  log: IntentLog<V>,
  entityTable: string,
  entityId: EntityId,
  value: V,
  revision: number
): IntentLog<V> {
  return syncBaseBatch(log, [{ entityId, entityTable, value, revision }]);
}

/** One authoritative row synced from a batch, as {@link syncBaseBatch} consumes it. */
export interface SyncBaseRow<V> extends BaseRow<V> {
  readonly entityId: EntityId;
  readonly entityTable: string;
}

/** The hard delete of an entity's row from the synced table, as {@link syncBaseBatch} consumes it. */
export interface SyncBaseDelete {
  readonly deleted: true;
  readonly entityId: EntityId;
  readonly entityTable: string;
}

/** One change of a sync batch: a synced row, or the hard delete of one. */
export type SyncBaseEntry<V> = SyncBaseRow<V> | SyncBaseDelete;

/**
 * Sync a whole batch of authoritative changes in one pass, then garbage-collect every confirmed
 * intent whose change is now reflected in base (the same handoff rule as {@link syncBase}, applied
 * per entry). The base map is copied once per batch, and that single draft copy is mutated for
 * every entry before the result is frozen back into the immutable log; N sequential `syncBase`
 * calls would copy the entire map per row, O(n²) to ingest a table of n rows. A caller that owns
 * its base map outright (the coordinator) skips even that copy: it writes the
 * {@link syncOutcome} into the map itself.
 *
 * A row older than the one already held for its entity (a lower `revision`, in base or earlier in
 * the same batch) is ignored: delivery is not ordered per entity (a snapshot applied after a newer
 * stream event, an at-least-once replay, one batch carrying an entity newest-first), and adopting
 * it would regress base below the confirmed intents the GC below lets go. A row at the same
 * revision is a re-delivery and replaces the held one.
 *
 * Entries apply in order. A delete drops the entity's base row, so a row after it in the batch is
 * adopted whatever its revision (the row was re-created). It also garbage-collects the entity's
 * `confirmed` intents, whether a row follows it or not: they were made on the deleted row. Without a
 * row, a confirmed create would keep overlaying one the server does not have. On a new row at a
 * revision that is not above theirs, they would hide its values and rebase a later edit past
 * another writer's (`rebaseOnOwnConfirmed`). The `queued` and `pending` intents stay: they
 * are writes the server has not answered yet, and its answer decides them.
 *
 * Throws on a row whose revision is below {@link FIRST_STORED_REVISION}, before any entry applies.
 */
export function syncBaseBatch<V extends object>(
  log: IntentLog<V>,
  entries: ReadonlyArray<SyncBaseEntry<V>>
): IntentLog<V> {
  if (entries.length === 0) return log;
  const outcome = syncOutcome(log.base, entries);
  const base = new Map(log.base);
  writeOutcome(base, outcome);
  const { gone, remade, rows } = outcome;
  const intents = log.intents.filter((it) => {
    if (it.status !== 'confirmed') return true;
    const key = entityKey(it);
    return !gone.has(key) && !remade.has(key) && !handedOff(it, rows.get(key)?.revision);
  });
  return { ...log, base, intents };
}

/** What a batch makes of the entities it names, by `rowKey`. */
export interface SyncOutcome<V> {
  /** The entities it leaves deleted. */
  readonly gone: ReadonlySet<string>;
  /** The entities it deletes and then gives a row again: a new one, on which no confirmed write was made. */
  readonly remade: ReadonlySet<string>;
  /** The row each other entity ends with: the newest of the batch and the one held. */
  readonly rows: ReadonlyMap<string, SyncBaseRow<V>>;
}

/**
 * Read a batch by the rules of {@link syncBaseBatch} over the rows held in `base`, changing nothing.
 * Internal to the kernel, for `syncBaseBatch` and the coordinator, which stores what a batch
 * collects before it adopts the batch.
 */
export function syncOutcome<V extends object>(
  base: Pick<ReadonlyMap<string, SyncBaseRow<V>>, 'get'>,
  entries: ReadonlyArray<SyncBaseEntry<V>>
): SyncOutcome<V> {
  const rows = new Map<string, SyncBaseRow<V>>();
  const gone = new Set<string>();
  const remade = new Set<string>();
  for (const entry of entries) {
    const key = rowKey(entry.entityTable, entry.entityId);
    if ('deleted' in entry) {
      rows.delete(key);
      remade.delete(key);
      gone.add(key);
      continue;
    }
    const { entityId, entityTable, value, revision } = entry;
    assertStoredRevision(entityId, revision);
    // A delete earlier in the batch took the row `base` holds.
    const isRemade = gone.delete(key);
    if (isRemade) remade.add(key);
    const held = isRemade ? undefined : (rows.get(key) ?? base.get(key));
    rows.set(
      key,
      held !== undefined && revision < held.revision
        ? held
        : Object.freeze({ entityId, entityTable, value, revision })
    );
  }
  return { gone, remade, rows };
}

/** Write `outcome` into `base`, a map the caller owns and has not handed out. */
export function writeOutcome<V>(base: Map<string, SyncBaseRow<V>>, outcome: SyncOutcome<V>): void {
  for (const key of outcome.gone) base.delete(key);
  for (const [key, row] of outcome.rows) base.set(key, row);
}

/** Whether a base row at `revision` carries the change of `confirmed`, a confirmed write. */
function handedOff(confirmed: Intent<unknown>, revision: number | undefined): boolean {
  return (
    confirmed.serverRevision !== undefined &&
    revision !== undefined &&
    confirmed.serverRevision <= revision
  );
}

/**
 * The reconciliation rule. Projected value = base overlaid by every *overlaying* intent, applied in
 * `createdAt` order so the most recent write to a field wins, where an intent
 * overlays iff
 *   status ∈ {queued, pending}  OR  (status = confirmed AND base.revision < serverRevision).
 * Layering them all (rather than only the newest) keeps an earlier in-flight or confirmed field on
 * screen while a later write to another field is queued, until base itself carries it (I1); each
 * confirmed intent lets go on its own once base reaches its `serverRevision`.
 * With no base, the entity's most-recent overlaying insert (a `create`) stands in
 * for it: a write made before the insert synced overlays the insert's change exactly as it would a
 * synced base, so the columns it does not touch keep the insert's values. The revision is then
 * {@link FIRST_STORED_REVISION}, so an edit pinned at it queues behind the insert. The insert is
 * recognized by its `op`, which the SQL overlay's create branch reads too. With neither a base nor an overlaying
 * insert there is no row to overlay, so it returns `undefined`, as SQL returns no row.
 *
 * An overlaying delete takes the row away, with every write before it. Only a create after it shows a row
 * again, which `appendIntent` allows once the delete has settled: the step history of `createLocalStore`
 * holds both.
 */
export function project<V extends object>(
  log: IntentLog<V>,
  entityTable: string,
  entityId: EntityId
): ProjectedEntity<V> | undefined {
  const key = rowKey(entityTable, entityId);
  const row = log.base.get(key);
  const overlaying = overlayingIntents(log, key, row);
  const deleted = overlaying.findLastIndex((it) => it.op === 'delete');
  const base = deleted === -1 ? row : undefined;
  const writes = overlaying.slice(deleted + 1);
  if (writes.length === 0) {
    return base === undefined
      ? undefined
      : { value: base.value, revision: base.revision, optimistic: false };
  }
  const insert = base === undefined ? writes.findLast((it) => it.op === 'create') : undefined;
  const baseValue = base?.value ?? (insert?.change as V | undefined);
  if (baseValue === undefined) return undefined;
  return {
    value: writes.reduce<V>((value, it) => ({ ...value, ...it.change }), baseValue),
    revision: base?.revision ?? FIRST_STORED_REVISION,
    optimistic: true,
  };
}

/**
 * The ids of intents whose `expectedRevision` differs between `before` and `after`: the queued
 * writes an `applyServerResult` ack rebased (see `rebaseOnAck`), each now an `update` or a `delete`
 * expecting the ack's `serverRevision`. The coordinator persists them in the same write as the ack.
 */
export function rebasedIds<V extends object>(
  before: IntentLog<V>,
  after: IntentLog<V>
): ReadonlyArray<IntentId> {
  const prior = new Map(before.intents.map((it) => [it.id, it.expectedRevision]));
  return after.intents
    .filter((it) => {
      const expected = prior.get(it.id);
      return expected !== undefined && expected !== it.expectedRevision;
    })
    .map((it) => it.id);
}

/** Find an intent by id (e.g. to inspect its status). */
export function findIntent<V extends object>(
  log: IntentLog<V>,
  intentId: IntentId
): Intent<Partial<V>> | undefined {
  return log.intents.find((it) => it.id === intentId);
}

/**
 * Select intents safe to garbage-collect: rows that are terminal and no longer overlay any
 * projection, so dropping them changes nothing a caller can observe through `project`/`findIntent`.
 * Three kinds would otherwise accumulate without bound:
 *   - `superseded`: a prior not-yet-submitted write to the same entity (`appendIntent`'s
 *     last-writer-wins rule marks it terminal, per I2, but never deletes it);
 *   - `abandoned`: a cancelled in-flight write (`abandonIntent`), terminal, never deleted;
 *   - `confirmed` whose `serverRevision` is already at-or-below its entity's current
 *     `base.revision`: the watermark `syncBase` uses to decide an intent no longer overlays (I5
 *     handoff). This covers a confirmed intent whose entity base advanced by some means other than
 *     that intent's own `applySync` call (e.g. its row was synced before the server's answer came),
 *     which `applySync`'s own per-call GC cannot have swept.
 * Excluded (the handoff invariant): `queued`/`pending` (always active overlays), `confirmed` above
 * base (still overlaying until its own handoff), and `rejected` (a plain reject or a surfaced
 * conflict; only `clearConflict` GCs the latter's dead intent; a rejected row is never
 * in this selector's output).
 */
export function collectGarbage<V extends object>(log: IntentLog<V>): ReadonlyArray<IntentId> {
  return garbageOver(log.intents, log.base);
}

/** {@link collectGarbage} over `intents` and the rows `base` gives. Internal to the kernel. */
export function garbageOver<V extends object>(
  intents: ReadonlyArray<Intent<Partial<V>>>,
  base: Pick<ReadonlyMap<string, BaseRow<V>>, 'get'>
): ReadonlyArray<IntentId> {
  return intents
    .filter(
      (it) =>
        it.status === 'superseded' ||
        it.status === 'abandoned' ||
        (it.status === 'confirmed' && handedOff(it, base.get(entityKey(it))?.revision))
    )
    .map((it) => it.id);
}

// ── internals ───────────────────────────────────────────────────────────────

/**
 * `expectedRevision` carried across one acked local write, or unchanged when the write says nothing
 * about it. The server applied the write to the exact revision it expected (`from`) and that
 * produced `to`, so the only thing between the two is this client's own write. An intent made
 * against `from` therefore loses sight of nothing by expecting `to`. One made against an older
 * revision does: whatever moved the row from there to `from` is not this write, and may be another
 * writer's, so it keeps its revision and the server answers it with a conflict.
 *
 * An edit of a row whose create has not synced expects {@link FIRST_STORED_REVISION}, the
 * placeholder `project` reports, and is carried across the create to the revision it really got.
 */
function acrossOwnWrite(expectedRevision: number, from: number, to: number): number {
  const madeAgainstIt =
    expectedRevision === from ||
    (from === BASELESS_REVISION && expectedRevision === FIRST_STORED_REVISION);
  return madeAgainstIt ? Math.max(expectedRevision, to) : expectedRevision;
}

/**
 * Self-conflict avoidance. When an intent for entity E acks at revision R, advance any *queued*
 * sibling intent for E that expects the same revision the acked intent did (`acrossOwnWrite`).
 *
 * The problem it solves: `expectedRevision` is captured at emit time from the base revision, and
 * `project`'s optimistic branch reports base (the overlay does not advance it). So editing the same
 * entity twice before the first write syncs back leaves the second intent expecting a revision its
 * own predecessor has already moved the server past, and it 409s the user against their own
 * keystrokes. Nothing is lost (the conflict surfaces with its authoritative snapshot per I4), but a
 * conflict prompt should indicate someone else's change without treating two local edits as a conflict.
 *
 * Why this cannot mask a foreign write: an ack at R is the server's statement that it applied this
 * intent to the revision this intent expected. Had a foreign write landed first, the revision check
 * would have produced a 409 instead, and this branch would never run. So `R` is provably a revision
 * this client authored, and rebasing a sibling that expected the same revision skips exactly one
 * thing: the client's own preceding write. A sibling that expected an older one (a draft opened
 * before a foreign write that the acked intent had seen) is left alone, and conflicts. A foreign
 * write landing after the ack is untouched by this: the sibling submits expecting R, the server is
 * past R, and it conflicts as it should. (Covered by the paired tests in coordinator.test.ts, and
 * "a stale edit beside an own acked write" in bindings.test.ts.)
 *
 * That argument needs R to be the revision the intent's own write produced. A replayed write may
 * answer with the row's current revision, which may include a foreign write that landed after the
 * original, so only an ack with `rebaseSiblings: true` rebases: the adapter proves R (`readAck`).
 * Any other ack leaves the siblings at their revision, so their own submits surface any foreign
 * write as a conflict, and a conflict with the client's own earlier write too.
 *
 * Scoped to `queued` (`isWaiting` of `applyServerResult`) for the same reason `supersededBy` is: a
 * `pending` sibling has already been submitted with its `expectedRevision`, so rebasing it would change
 * the client's record of a question already asked while leaving the submitted question unchanged. A revision is never
 * lowered, so a late/out-of-order ack is a no-op rather than a regression of the watermark.
 *
 * The coordinator persists the rebased `expectedRevision` together with the ack (`rebasedIds`), in
 * one `IntentPersistence.write`.
 */
function rebaseOnAck<V extends object>(
  it: Intent<Partial<V>>,
  target: Intent<Partial<V>>,
  result: ServerResult<V>
): Intent<Partial<V>> {
  if (result.kind !== 'ack' || !result.rebaseSiblings) return it;
  if (entityKey(it) !== entityKey(target)) return it;
  const expectedRevision = acrossOwnWrite(
    it.expectedRevision,
    target.expectedRevision,
    result.serverRevision
  );
  if (expectedRevision === it.expectedRevision) return it;
  // An insert behind an acked insert of its entity: the row is there, so it changes that row.
  const op = it.op === 'create' ? 'update' : it.op;
  return carrySent(it, Object.freeze({ ...it, expectedRevision, op }));
}

/**
 * Intents the submit port has been handed at least once (see `requeue`), which `supersededBy`
 * never selects while they are queued. Every copy of a marked intent (`submit`, `rebaseOnAck`) is
 * marked too, except the one `release` makes. Held out of band like {@link provenRevision}, keyed
 * by the frozen intent, because the fact is not part of the exported `Intent` shape.
 */
const sentIntents = new WeakSet<object>();

/** `next`, a copy of `it`, marked sent when `it` is. */
function carrySent<T extends object>(it: object, next: T): T {
  if (sentIntents.has(it)) sentIntents.add(next);
  return next;
}

/**
 * Whether the submit port was handed `it` and the server's answer is still open: it is on the wire,
 * or queued again after a failed attempt, which a later flush repeats by its id.
 */
export function awaitsAnswer(it: Intent<unknown>): boolean {
  return it.status === 'pending' || (it.status === 'queued' && sentIntents.has(it));
}

/** `it` as `queued`, marked sent. */
function sentCopy<V extends object>(it: Intent<Partial<V>>): Intent<Partial<V>> {
  const queued = Object.freeze({ ...it, status: 'queued' as const });
  sentIntents.add(queued);
  return queued;
}

/**
 * Take a queued intent for the submit port before its row says `pending`: it stays `queued`, marked
 * sent, so no later write supersedes it while the claim is stored. `submit` follows once it is, or
 * {@link release} when it could not be. Internal to the kernel, for the coordinator.
 */
export function claim<V extends object>(log: IntentLog<V>, intentId: IntentId): IntentLog<V> {
  return transition(log, intentId, (it) => (it.status === 'queued' ? sentCopy(it) : it));
}

/**
 * Undo {@link claim} for an intent the submit port has never been handed: without the sent mark, a
 * later write to the same keys supersedes it again.
 */
export function release<V extends object>(log: IntentLog<V>, intentId: IntentId): IntentLog<V> {
  return transition(log, intentId, (it) =>
    it.status === 'queued' ? Object.freeze({ ...it }) : it
  );
}

/**
 * Undo an emit that could not be stored: drop the intent it appended and return the
 * writes it superseded to `queued`. Only an intent still `superseded` is restored; one that was
 * revoked while the emit was persisting stays gone (`collectGarbage` keeps them while the emit persists). One in
 * `refused` waited for a create the server has refused since: it is restored as refused, with its
 * notice (see `refuse`). The dropped intent's own notice goes with it. Internal to the kernel, for the
 * coordinator.
 */
export function rollbackEmit<V extends object>(
  log: IntentLog<V>,
  createdId: IntentId,
  supersededIds: ReadonlySet<IntentId>,
  refused: RefusedWrites<V>
): IntentLog<V> {
  const restored = new Map<IntentId, BaseRow<V> | undefined>();
  const intents = log.intents
    .filter((it) => it.id !== createdId)
    .map((it) => {
      if (!supersededIds.has(it.id) || it.status !== 'superseded') return it;
      if (refused.has(it.id)) restored.set(it.id, refused.get(it.id));
      return Object.freeze({ ...it, status: 'queued' as const });
    });
  const conflicts = log.conflicts.filter((it) => it.intentId !== createdId);
  const rejects = log.rejects.filter((it) => it.intentId !== createdId);
  return refuse({ base: log.base, intents, conflicts, rejects }, restored);
}

/**
 * Confirmed intents whose `serverRevision` is proven to be the revision their own write produced:
 * an ack with `rebaseSiblings: true` (see {@link ServerResult}). An ack that cannot prove it may
 * carry the row's current revision, which may include a foreign write, so it is never a rebase
 * target. Held out of band, keyed by the frozen confirmed intent, because the proof is not part of
 * the exported `Intent` shape. A WeakSet entry dies with the intent.
 */
const provenRevision = new WeakSet<object>();

/**
 * Self-conflict avoidance for an edit emitted after its entity's own acked write, the other half of
 * {@link rebaseOnAck}, which only reaches intents queued before the ack. `expectedRevision` is read
 * from the base revision, and `project`'s optimistic branch reports base, so
 * while the changelog stream lags (or reconnects) a new edit still carries the revision the user's
 * own acked save has already moved the server past, and 409s against it.
 *
 * Follows the entity's own confirmed intents that still overlay
 * (`base.revision < serverRevision`, the exact condition `overlayingIntents` uses) and whose revision is
 * proven to be what their write produced, from `expectedRevision` on: each one made against the
 * revision reached so far moves it to the one it produced (`acrossOwnWrite`). They are in log order,
 * which is the order they were sent in. An edit older than the first of them keeps its revision, and
 * so does one whose chain has a write missing. Once the stream delivers the write, the intent stops
 * overlaying, is dropped by `syncBaseBatch`, and the base revision is the right one again.
 *
 * Cannot mask a foreign write, by `rebaseOnAck`'s argument: a proven ack at R means the server
 * applied this client's write on the revision it expected, so nothing else is between the two.
 * A foreign write landing after the ack moves the server past R and the edit still conflicts.
 */
function rebaseOnOwnConfirmed<V extends object>(
  log: IntentLog<V>,
  key: string,
  expectedRevision: number
): number {
  const baseRevision = log.base.get(key)?.revision ?? Number.NEGATIVE_INFINITY;
  let rebased = expectedRevision;
  for (const it of log.intents) {
    if (it.status !== 'confirmed' || !provenRevision.has(it) || entityKey(it) !== key) continue;
    if (it.serverRevision !== undefined && baseRevision < it.serverRevision) {
      rebased = acrossOwnWrite(rebased, it.expectedRevision, it.serverRevision);
    }
  }
  return rebased;
}

function transition<V extends object>(
  log: IntentLog<V>,
  intentId: IntentId,
  step: (it: Intent<Partial<V>>) => Intent<Partial<V>>
): IntentLog<V> {
  let changed = false;
  const intents = log.intents.map((it) => {
    if (it.id !== intentId) return it;
    const next = step(it);
    if (next !== it) changed = true;
    return next;
  });
  return changed ? { ...log, intents } : log;
}

/**
 * Every overlaying intent for the entity of `key`, oldest first by `createdAt` (equal `createdAt` keep log order, so
 * the later-appended write layers on top; `appendIntent` keeps `createdAt` strictly increasing, so only a log
 * built some other way has ties).
 */
function overlayingIntents<V extends object>(
  log: IntentLog<V>,
  key: string,
  base: BaseRow<V> | undefined
): ReadonlyArray<Intent<Partial<V>>> {
  const baseRevision = base?.revision ?? Number.NEGATIVE_INFINITY;
  return log.intents
    .filter(
      (it) =>
        entityKey(it) === key &&
        (it.status === 'queued' ||
          it.status === 'pending' ||
          (it.status === 'confirmed' &&
            it.serverRevision !== undefined &&
            baseRevision < it.serverRevision))
    )
    .toSorted((a, b) => a.createdAt - b.createdAt);
}
