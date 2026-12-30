// What a double of `IntentPersistence` does with a write: name it in one line, or apply it to rows.
import type { IntentChange } from '../intent/store.js';

/**
 * A write as `insert:i2:queued:supersedes i1`, `update:i1:confirmed:2`, `update:i1:rejected:-:refuses
 * i2` or `remove:i1,i2`.
 */
export function describeWrite<V extends object>([first, ...others]: ReadonlyArray<
  IntentChange<V>
>): string {
  if (first === undefined) return 'nothing';
  if (first.op === 'remove') return `remove:${first.ids.join(',')}`;
  const given = (status: string): ReadonlyArray<string> =>
    others.flatMap((it) => (it.op === 'update' && it.set.status === status ? it.ids : []));
  if (first.op === 'insert') {
    const superseded = given('superseded');
    return (
      `insert:${first.intent.id}:${first.intent.status}` +
      (superseded.length > 0 ? `:supersedes ${superseded.join(',')}` : '')
    );
  }
  const refused = given('rejected');
  return (
    `update:${first.ids.join(',')}:${first.set.status}:${first.set.serverRevision ?? '-'}` +
    (refused.length > 0 ? `:refuses ${refused.join(',')}` : '')
  );
}

/** Applies a write to the statuses of `statebloom_intents`' rows by id: an id twice fails, a missing one is skipped. */
export function writeStatuses<V extends object>(
  rows: Map<string, string>,
  changes: ReadonlyArray<IntentChange<V>>
): void {
  for (const it of changes) {
    if (it.op === 'insert') {
      if (rows.has(it.intent.id)) {
        throw new Error(`duplicate key value violates "intents_pkey": ${it.intent.id}`);
      }
      rows.set(it.intent.id, it.intent.status);
    } else if (it.op === 'remove') {
      for (const id of it.ids) rows.delete(id);
    } else if (it.set.status !== undefined) {
      for (const id of it.ids) if (rows.has(id)) rows.set(id, it.set.status);
    }
  }
}

/** The status a write gives its first intent; undefined for a deletion. */
export function statusWritten<V extends object>([first]: ReadonlyArray<IntentChange<V>>):
  | string
  | undefined {
  if (first?.op === 'insert') return first.intent.status;
  return first?.op === 'update' ? first.set.status : undefined;
}

/** The id of the intent a write inserts, if it does. */
export function insertedBy<V extends object>([first]: ReadonlyArray<IntentChange<V>>):
  | string
  | undefined {
  return first?.op === 'insert' ? first.intent.id : undefined;
}
