// `fromObject`: turn a plain object into a bag of per-key signals so per-field UI bindings get
// fine-grained updates without one hand-written `signal(...)` per field (the helper recommended by
// `reactivity_api_gap_analysis.md` §3 item 4). It is built entirely on `signal()` and adds no new
// reactive primitive, which is why it lives in its own sibling module rather than in `signals.ts`.
//
// Scope: local view state only, not a store.
// This is `fromObject`, not `createStore`. It does not do any of:
//   - Proxy-based property interception (every read/write goes through an explicit `Signal`)
//   - deep/nested reactivity (a nested object value becomes one `Signal<NestedObject>`, replaced
//     wholesale on write; see "Shallow by design" below)
//   - `produce()` (Immer-style draft mutation) or `reconcile()` (diff-and-patch an incoming object)
// `reactivity_api_gap_analysis.md` §3 item 4 rejects a general, Solid-style `createStore` here:
// reactive structured data that is synced, durable, or shared already has a purpose-built home in
// `@statebloom/store`'s projection/intent-log/optimism-as-join layer. A second, parallel
// deep-reactivity mechanism that is not wired to sync or persistence would fragment that model.
//
//   - Use `fromObject` for ephemeral local view state: a `defineView` `state()` factory that wants
//     several independently-updating fields (form-draft UI flags, a filter/sort/paging trio, a
//     wizard step plus per-step scratch values) without writing `signal(...)` once per field.
//   - Use `@statebloom/store` (projections, the intent log, optimism-as-join) for anything
//     synced, durable, or shared across tabs or clients.
//
// Shallow by design.
// `fromObject` is a one-level helper: it creates one `Signal<V>` per own enumerable key of `obj`,
// each seeded with that key's current value. If a value is itself an object, the resulting signal
// holds that whole nested object; writing a nested field means `.set()`-ing a new nested object,
// not mutating in place. Deep, path-addressable reactivity into nested structures is `createStore`
// territory, which this helper does not enter.

import { signal, type Signal } from './signals.js';

/** A bag of per-key {@link Signal}s, one per own enumerable key of `T`, each holding that key's
 * value type. Produced by {@link fromObject}. */
export type SignalBag<T extends object> = { [K in keyof T]: Signal<T[K]> };

/**
 * Turn a plain object into a bag of per-key signals, one `signal(obj[key])` per own enumerable key
 * of `obj`. Reading one key (calling it / `.get()`) inside a running effect/computed subscribes only
 * to that key; writing one key (`.set()`) notifies only that key's subscribers, and — because each
 * key is an independent `signal()` — an unchanged write (`Object.is` by default) is a no-op that
 * never touches sibling keys. Both properties come for free from `signal()` itself; this helper adds
 * no new reactive machinery, only the per-key bookkeeping.
 *
 * Shallow, one level only; see the module header's "Shallow by design" section. For anything
 * synced, durable, or shared, use `@statebloom/store` instead; this is local view state only.
 */
export function fromObject<T extends object>(obj: T): SignalBag<T> {
  // The one acceptable `as`: `Object.keys` always returns `string[]`, but every key it can produce
  // for `obj: T` is in fact a `keyof T` (own enumerable keys of `T` itself, nothing external mixed
  // in) — this narrows at that boundary rather than casting the whole bag.
  const keys = Object.keys(obj) as (keyof T)[];
  const bag = {} as SignalBag<T>;
  for (const key of keys) {
    bag[key] = signal(obj[key]);
  }
  return bag;
}
