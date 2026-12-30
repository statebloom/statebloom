// The coordinator's log, indexed by intent id and by entity. A write, and each step of a flush, changes
// the intents of one entity, so it looks these up instead of walking the log.
// The transitions stay those of `machine.ts`: they take the part of the log that is one entity's.

import type { IntentId } from '@statebloom/core';
import type { Intent } from '@statebloom/boundaries';
import { entityKey } from '../id-key.js';
import type { IntentLog } from './machine.js';

/** An intent log that is read and replaced whole, or by entity. */
export interface LogIndex<V extends object> {
  readonly base: IntentLog<V>['base'];
  readonly conflicts: IntentLog<V>['conflicts'];
  /** The intent `id`, or undefined when the log does not hold it. */
  get(id: IntentId): Intent<Partial<V>> | undefined;
  /**
   * The whole log, an immutable value. Reading it after an `update` lists every intent again, and so
   * does the next `get`, `of` or `update` after it was set.
   */
  log: IntentLog<V>;
  /** The highest `createdAt` in the log, `-Infinity` when it is empty: a new write's is above it. */
  newestAt(): number;
  /** The log with the intents of the entity `key` (its `rowKey`) alone, in log order. */
  of(key: string): IntentLog<V>;
  readonly rejects: IntentLog<V>['rejects'];
  /** The number of intents in `queued` and in `pending`. */
  unanswered(): Readonly<Counts>;
  /**
   * Replaces the intents of the entity `key`, and the notices, with what `step` makes of `of(key)`. It
   * may append intents, which are then the last of the whole log. It removes none and leaves `base`
   * alone.
   */
  update(key: string, step: (log: IntentLog<V>) => IntentLog<V>): void;
}

interface Counts {
  pending: number;
  queued: number;
}

interface Indexes<V> {
  readonly byEntity: Map<string, ReadonlyArray<Intent<Partial<V>>>>;
  /** In log order: replacing the value of a key keeps its place. */
  readonly byId: Map<IntentId, Intent<Partial<V>>>;
  readonly counts: Counts;
  newestAt: number;
}

function count(counts: Counts, it: Intent<unknown>, by: 1 | -1): void {
  if (it.status === 'queued' || it.status === 'pending') counts[it.status] += by;
}

export function createLogIndex<V extends object>(initial: IntentLog<V>): LogIndex<V> {
  let { base, conflicts, rejects } = initial;
  // The intents as a list, as indexes, or both. Each is made from the other when it is asked for.
  let intents: IntentLog<V>['intents'] | undefined = initial.intents;
  let whole: IntentLog<V> | undefined = initial;
  let built: Indexes<V> | undefined;

  function indexes(): Indexes<V> {
    if (built !== undefined) return built;
    const byEntity = new Map<string, Array<Intent<Partial<V>>>>();
    const byId: Indexes<V>['byId'] = new Map();
    const counts: Counts = { pending: 0, queued: 0 };
    let newestAt = Number.NEGATIVE_INFINITY;
    for (const it of intents ?? []) {
      const key = entityKey(it);
      const own = byEntity.get(key);
      if (own === undefined) byEntity.set(key, [it]);
      else own.push(it);
      byId.set(it.id, it);
      count(counts, it, 1);
      newestAt = Math.max(newestAt, it.createdAt);
    }
    built = { byEntity, byId, counts, newestAt };
    return built;
  }

  function of(key: string): IntentLog<V> {
    return { base, intents: indexes().byEntity.get(key) ?? [], conflicts, rejects };
  }

  return {
    get base() {
      return base;
    },
    get conflicts() {
      return conflicts;
    },
    get rejects() {
      return rejects;
    },
    get log() {
      intents ??= [...indexes().byId.values()];
      whole ??= { base, intents, conflicts, rejects };
      return whole;
    },
    set log(next) {
      ({ base, conflicts, intents, rejects } = next);
      whole = next;
      built = undefined;
    },
    get: (id) => indexes().byId.get(id),
    newestAt: () => indexes().newestAt,
    of,
    unanswered() {
      if (built !== undefined) return built.counts;
      const counts: Counts = { pending: 0, queued: 0 };
      for (const it of intents ?? []) count(counts, it, 1);
      return counts;
    },
    update(key, step) {
      const before = of(key);
      const after = step(before);
      if (after === before) return;
      const index = indexes();
      const { byEntity, byId, counts } = index;
      byEntity.set(key, after.intents);
      for (const it of after.intents) {
        const held = byId.get(it.id);
        if (held === it) continue;
        if (held === undefined) index.newestAt = Math.max(index.newestAt, it.createdAt);
        else count(counts, held, -1);
        count(counts, it, 1);
        byId.set(it.id, it);
      }
      ({ conflicts, rejects } = after);
      intents = undefined;
      whole = undefined;
    },
  };
}
