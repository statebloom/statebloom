// `keyedMap`: a general per-key incrementality combinator. Turns a
// `ReadonlySignal`/`Signal`/`Computed`-shaped array source into a live, identity-keyed collection
// where a value change on one key notifies only that key's subscribers, and an insert, removal or
// reorder notifies only the collection. Built entirely on the public `./signals.js` surface, so it
// lives in its own sibling module, like `from-object.ts`.
//
// Do not merge it with `fromObject` (a fixed key set with nothing to dispose) or `virtual-list-identity.ts`
// (rank<->id remapping that holds no signals). `virtual-list.ts` does not use it.
//
// TWO NOTIFICATION CHANNELS. One internal signal holds the key array and is written only when the
// key sequence changes; `entries()`/`keys()` read it. One `signal<T>` per key holds that key's
// value. A reorder is structural. Each source update syncs inside one `batch()`, so it produces
// exactly one flush.
//
// DISPOSAL AND THE OWNER-SCOPE MECHANISM. With a mapper, each key gets an owner effect created under
// `unowned()` that runs the mapper once inside `untrack()`. The effect has no sources, so it never
// re-runs, yet `onCleanup()` calls and effects created in `mapper` attach to it, and
// `ownerDispose()` on removal tears them down. `unowned()` keeps the source-watching effect from
// owning the key's scope. The bare-signal form creates no owner effect. `dispose()` on the map is
// explicit; a map created inside a running effect stops syncing when that effect re-runs, and one created
// in the `state()` of an element when the element is removed, unless it was created under `unowned()`.
// Neither releases the scopes of the keys, so call `dispose()` too (`host.addDisposer`) when there is a mapper.
//
// Rules:
//   - `source` is typed `() => readonly T[]`, the narrowest shape its one tracked read needs.
//   - Duplicate keys throw, validated before anything is mutated; never last-wins.
//   - `options.equals` is forwarded to each key's `signal()`. There is no `name` option.
//   - ENTRIES() IDENTITY: `entries()` returns a fresh array, but each element is the same
//     `{ key, value }` object for as long as that key lives.
//   - `get(key)` is untracked, like `peek()`; the signal it returns tracks normally.
//   - Sync order: validate, create the records of new keys, update values, dispose removed keys,
//     then write the structural signal only if the sequence changed. A `peek()`/`get()` from another
//     effect mid-sync must never see a stale value or a key about to disappear.
//   - A mapper that throws changes nothing: the new keys' scopes are released and the map stays as it
//     was. A cleanup that throws strands no other key and is rethrown once the sync or the dispose is
//     complete (`releaseAll`).
//
// No product call site, by intent (the README's "Why `keyedMap` is here").
//
// Design decisions and rejected alternatives: packages/view/DESIGN.md, `keyed-map.ts`.

import {
  batch,
  effect,
  onCleanup,
  readonly,
  signal,
  unowned,
  untrack,
  type Dispose,
  type ReadonlySignal,
  type Signal,
  type SignalOptions,
} from './signals.js';

/** One live entry in a {@link KeyedMap}: a stable identity plus its current value (a
 * `ReadonlySignal<T>` in the 2-arg form, or whatever `U` the mapper derived, in the mapper form).
 * The same object is reused across structural rebuilds for as long as `key` stays alive; see the
 * module header's "ENTRIES() IDENTITY" section. */
export interface KeyedEntry<K, V> {
  readonly key: K;
  readonly value: V;
}

/** Options accepted by {@link keyedMap}: only `equals`. See the module header's `options.equals`
 * section for why it exists and why there is no `name` option. */
export interface KeyedMapOptions<T> {
  readonly equals?: ((a: T, b: T) => boolean) | false;
}

/** The live, identity-keyed collection produced by {@link keyedMap}. */
export interface KeyedMap<K, V> {
  /** Tear down the source-watching effect and every live key's owner scope (mapper form only).
   * Call it explicitly (nothing registers it automatically); see the module header. */
  dispose(): void;
  /** Tracked read: subscribes to structural change only (insert / remove / reorder), never to a
   * value change on an existing key. Reflects source order. */
  entries(): ReadonlyArray<KeyedEntry<K, V>>;
  /** Untracked lookup of one key's current entry value (a `ReadonlySignal<T>`, or the mapper's `U`).
   * `undefined` if `key` is not currently present. See the module header's `get(key)` rule. */
  get(key: K): V | undefined;
  /** Tracked read of just the key sequence — same structural-change-only subscription as
   * {@link KeyedMap.entries}. */
  keys(): readonly K[];
}

/** True iff `a` and `b` name the exact same keys in the exact same order. The one place this module
 * decides "is this a structural change" — see the module header's notification-channels section. */
function sameKeyOrder<K>(a: readonly K[], b: readonly K[]): boolean {
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i++) {
    if (!Object.is(a[i], b[i])) return false;
  }
  return true;
}

/** Run every disposer by the rule for the cleanups of one scope, by making them that: one that throws
 * does not stop the others, and the errors are thrown afterwards (several as an `AggregateError`). */
function releaseAll(disposers: readonly Dispose[]): void {
  unowned(() => effect(() => disposers.forEach(onCleanup)))();
}

/** {@link releaseAll}, then throw `error`, with whatever a disposer threw after it. */
function releaseAndThrow(error: unknown, disposers: readonly Dispose[]): never {
  releaseAll([
    () => {
      throw error;
    },
    ...disposers,
  ]);
  throw error;
}

interface KeyRecord<T, K, V> {
  readonly entry: KeyedEntry<K, V>;
  /** Set only when a mapper was given — see the module header's owner-scope section. */
  readonly ownerDispose: Dispose | undefined;
  readonly valueSignal: Signal<T>;
}

function createKeyedMap<T, K, V>(
  source: () => readonly T[],
  keyOf: (item: T) => K,
  mapper: ((value: ReadonlySignal<T>, key: K) => V) | undefined,
  options: KeyedMapOptions<T> | undefined
): KeyedMap<K, V> {
  const equalsOption = options?.equals;
  const valueSignalOptions: SignalOptions<T> | undefined =
    equalsOption !== undefined ? { equals: equalsOption } : undefined;

  const records = new Map<K, KeyRecord<T, K, V>>();
  const keysSignal: Signal<readonly K[]> = signal<readonly K[]>([]);

  function createRecord(item: T, key: K): KeyRecord<T, K, V> {
    const valueSignal = signal(item, valueSignalOptions);
    const readonlyValue = readonly(valueSignal);
    if (mapper === undefined) {
      // `V` is `ReadonlySignal<T>` in this branch by construction of the two public `keyedMap`
      // overloads below — the internal, single-implementation `V` can't express that correlation
      // itself. This is the narrowest boundary at which the two overloads reconverge into one `V`
      // (mirrors `from-object.ts`'s house style for this exact situation).
      const value = readonlyValue as unknown as V;
      return { valueSignal, ownerDispose: undefined, entry: { key, value } };
    }
    // The owner effect: runs `mapper` exactly once, untracked (see the module header's "DISPOSAL
    // AND THE OWNER-SCOPE MECHANISM"), so `onCleanup()` inside `mapper` attaches to this effect and
    // fires when `ownerDispose()` runs on key removal. Unowned: it is created while the
    // source-watching effect runs, but lives until its key leaves, not until that effect re-runs.
    let mapped!: V; // assigned synchronously below — `effect()` force-runs its body once on creation
    const ownerDispose = unowned(() =>
      effect(() => {
        mapped = untrack(() => mapper(readonlyValue, key));
      })
    );
    return { valueSignal, ownerDispose, entry: { key, value: mapped } };
  }

  /** The disposes of the owner scopes of `from`; empty without a mapper. */
  function scopesOf(from: Iterable<KeyRecord<T, K, V>>): Dispose[] {
    const scopes: Dispose[] = [];
    for (const { ownerDispose } of from) if (ownerDispose !== undefined) scopes.push(ownerDispose);
    return scopes;
  }

  function syncFromSource(items: readonly T[]): void {
    // (1) Validate the full incoming key set before mutating anything, so a duplicate-key source
    // never leaves the map partially synced (module header, "Duplicate keys throw").
    const nextKeys: K[] = [];
    const seen = new Set<K>();
    const pairs: Array<{
      readonly existing: KeyRecord<T, K, V> | undefined;
      readonly item: T;
      readonly key: K;
    }> = [];
    for (const item of items) {
      const key = keyOf(item);
      if (seen.has(key)) {
        throw new Error(`keyedMap: duplicate key ${String(key)}`);
      }
      seen.add(key);
      nextKeys.push(key);
      pairs.push({ existing: records.get(key), item, key });
    }

    // (2) Create the new keys' records aside, so a mapper that throws leaves the map as it was; then
    // add them and update the existing per-key value signals.
    const created: Array<KeyRecord<T, K, V>> = [];
    try {
      for (const { existing, item, key } of pairs) {
        if (existing === undefined) created.push(createRecord(item, key));
      }
    } catch (error) {
      releaseAndThrow(error, scopesOf(created));
    }
    for (const record of created) records.set(record.entry.key, record);
    for (const { existing, item } of pairs) existing?.valueSignal.set(item);

    // (3) Dispose and remove keys no longer present.
    const removed: Array<KeyRecord<T, K, V>> = [];
    for (const [key, record] of records) if (!seen.has(key)) removed.push(record);
    commitKeys(removed, nextKeys);
  }

  /** Release the scopes of `removed`, then, also when a cleanup threw, take those records out and
   * write the structural signal if the key sequence changed. That check keeps a pure value update
   * from ever touching the collection's subscribers. */
  function commitKeys(removed: ReadonlyArray<KeyRecord<T, K, V>>, nextKeys: readonly K[]): void {
    try {
      const scopes = scopesOf(removed);
      if (scopes.length > 0) releaseAll(scopes);
    } finally {
      for (const { entry } of removed) records.delete(entry.key);
      if (!sameKeyOrder(keysSignal.peek(), nextKeys)) keysSignal.set(nextKeys);
    }
  }

  // `batch()`: the scopes' cleanups are caller code that may write signals; one flush for all of it.
  // The empty key array is written because a disposed map is empty for every accessor: `keys()`
  // must not name keys that `get()` says do not exist, and `entries()` would throw its
  // internal-invariant guard. An effect still subscribed to `entries()`/`keys()` re-runs once and sees
  // an empty collection; a second `dispose()` notifies nobody.
  const releaseRecords = (): void => batch(() => commitKeys([...records.values()], []));

  let sourceEffectDispose: Dispose;
  try {
    sourceEffectDispose = effect(() => {
      const items = source(); // the one tracked read of `source` — see the module header's `source` rule
      batch(() => {
        syncFromSource(items);
      });
    });
  } catch (error) {
    // The caller gets no map to dispose. The keys may be live already: the flush at the end of the
    // sync can throw too.
    releaseAndThrow(error, [releaseRecords]);
  }

  return {
    entries(): ReadonlyArray<KeyedEntry<K, V>> {
      const keys = keysSignal(); // tracked: structural change only
      const result: Array<KeyedEntry<K, V>> = [];
      for (const key of keys) {
        const record = records.get(key);
        if (record === undefined) {
          // Invariant: `keysSignal` is written only from `syncFromSource`, in lockstep with
          // `records` — every key it names has a live record. Fail loud rather than silently
          // return an array shorter than `keys()`.
          throw new Error(
            `keyedMap: internal invariant violated — no record for key ${String(key)}`
          );
        }
        result.push(record.entry);
      }
      return result;
    },
    keys(): readonly K[] {
      return keysSignal(); // tracked: structural change only
    },
    get(key: K): V | undefined {
      return records.get(key)?.entry.value; // untracked — see module header
    },
    dispose(): void {
      releaseAll([sourceEffectDispose, releaseRecords]);
    },
  };
}

/**
 * Per-key incrementality over a live array `source`: each item's identity (`keyOf(item)`) gets its
 * own `signal<T>`, so a value change on one item notifies only that key's subscribers. Insert /
 * remove / reorder are structural and notify `entries()`/`keys()` instead; see the module header for
 * the full design ("TWO NOTIFICATION CHANNELS").
 *
 * `source` is any zero-arg callable returning the current array — a `Signal`, `ReadonlySignal`,
 * `Computed`, or a plain function reading signals; see the module header's `source` rule.
 *
 * A duplicate `keyOf` result across `source`'s current items throws (module header,
 * "Duplicate keys throw").
 */
export function keyedMap<T, K>(
  source: () => readonly T[],
  keyOf: (item: T) => K,
  options?: KeyedMapOptions<T>
): KeyedMap<K, ReadonlySignal<T>>;
/**
 * Mapper form: each key's `ReadonlySignal<T>` is passed through `mapper` exactly once, in an owner
 * scope where `onCleanup()` works — see the module header's "DISPOSAL AND THE OWNER-SCOPE MECHANISM".
 * `entries()`/`get()` then hand back the mapper's `U`, never the raw signal.
 */
export function keyedMap<T, K, U>(
  source: () => readonly T[],
  keyOf: (item: T) => K,
  mapper: (value: ReadonlySignal<T>, key: K) => U,
  options?: KeyedMapOptions<T>
): KeyedMap<K, U>;
export function keyedMap<T, K, U>(
  source: () => readonly T[],
  keyOf: (item: T) => K,
  mapperOrOptions?: ((value: ReadonlySignal<T>, key: K) => U) | KeyedMapOptions<T>,
  maybeOptions?: KeyedMapOptions<T>
): KeyedMap<K, ReadonlySignal<T>> | KeyedMap<K, U> {
  if (typeof mapperOrOptions === 'function') {
    return createKeyedMap<T, K, U>(source, keyOf, mapperOrOptions, maybeOptions);
  }
  return createKeyedMap<T, K, ReadonlySignal<T>>(source, keyOf, undefined, mapperOrOptions);
}
