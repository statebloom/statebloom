// Property-based generalization of keyed-map.test.ts's fixed-fixture coverage,
// following `virtual-list-identity.property.test.ts`'s and `signals.property.test.ts`'s conventions:
// `fast-check` via a default import, and `numRuns` bounded per property with the reason inline.
//
// The reference model is deliberately naive: a plain array, rebuilt from scratch on every step via
// `Array.prototype` calls, never reusing an item's object identity. Driving `keyedMap`'s `source`
// signal with a fresh object graph on every step (never the reference array's own objects) is what
// makes this a test of `keyedMap`'s own change detection rather than of `Object.is` doing the
// work for it — see keyed-map.ts's default per-key `equals`, which is exactly `Object.is`.
import { describe, expect, it } from 'vitest';
import fc from 'fast-check';
import { onCleanup, signal } from './signals.js';
import { keyedMap } from './keyed-map.js';

interface Item {
  readonly id: string;
  readonly value: number;
}

// Small closed universe of ids, matching virtual-list-identity.property.test.ts's convention — small enough
// that inserts/removes/reorders collide and interact often, large enough to be interesting.
const POOL = ['a', 'b', 'c', 'd', 'e', 'f', 'g', 'h'] as const;

type Op =
  | { readonly at: number; readonly id: string; readonly kind: 'insert'; readonly value: number }
  | { readonly id: string; readonly kind: 'remove' }
  | { readonly id: string; readonly kind: 'update'; readonly value: number }
  | { readonly from: number; readonly kind: 'reorder'; readonly to: number };

const opArb: fc.Arbitrary<Op> = fc.oneof(
  fc.record({
    kind: fc.constant('insert' as const),
    id: fc.constantFrom(...POOL),
    value: fc.integer({ min: 0, max: 1000 }),
    at: fc.nat(POOL.length),
  }),
  fc.record({
    kind: fc.constant('remove' as const),
    id: fc.constantFrom(...POOL),
  }),
  fc.record({
    kind: fc.constant('update' as const),
    id: fc.constantFrom(...POOL),
    value: fc.integer({ min: 0, max: 1000 }),
  }),
  fc.record({
    kind: fc.constant('reorder' as const),
    from: fc.nat(POOL.length),
    to: fc.nat(POOL.length),
  })
);

/** The naive recompute-everything reference: applies one op by rebuilding the whole array. An
 * `insert` for an id already present is a no-op (matches `keyedMap`'s duplicate-key-throws contract
 * by simply never generating a duplicate for it to throw on — the throw path has its own dedicated
 * unit coverage in keyed-map.test.ts). */
function applyOp(items: readonly Item[], op: Op): readonly Item[] {
  switch (op.kind) {
    case 'insert': {
      if (items.some((i) => i.id === op.id)) return items;
      const at = Math.min(Math.max(op.at, 0), items.length);
      const next = items.slice();
      next.splice(at, 0, { id: op.id, value: op.value });
      return next;
    }
    case 'remove':
      return items.filter((i) => i.id !== op.id);
    case 'update':
      return items.map((i) => (i.id === op.id ? { id: i.id, value: op.value } : i));
    case 'reorder': {
      if (items.length < 2) return items;
      const from = op.from % items.length;
      const to = op.to % items.length;
      const next = items.slice();
      const removed = next.splice(from, 1);
      const moved = removed[0];
      if (moved === undefined) return items; // unreachable (from is always a valid index here)
      next.splice(to, 0, moved);
      return next;
    }
  }
}

describe('property: keyedMap observable state matches a naive recompute-everything reference (AC7)', () => {
  it("keys() order, every key's current value, and every removed key's disposal match the reference after every step of an arbitrary insert/remove/update/reorder sequence", () => {
    fc.assert(
      fc.property(fc.array(opArb, { minLength: 0, maxLength: 25 }), (ops) => {
        const source = signal<Item[]>([]);
        // The mapper form (identity mapper, `(value) => value`) is used deliberately rather than the
        // bare 2-arg form: `onCleanup` inside it lets this property also assert the disposal half of
        // the contract (AC3) — a key that leaves `reference` must end up in `disposedKeys` — not just
        // the value/order half. A state-only property built on the 2-arg form cannot observe disposal
        // at all, since disposal is a mapper-form-only concept, and a property that cannot see it
        // would pass vacuously.
        const disposedKeys = new Set<string>();
        const km = keyedMap(
          source,
          (item) => item.id,
          (value, key) => {
            onCleanup(() => disposedKeys.add(key));
            return value;
          }
        );
        let reference: readonly Item[] = [];
        let liveIds = new Set<string>();

        const assertMatches = (): void => {
          expect(km.keys()).toEqual(reference.map((i) => i.id));
          for (const item of reference) {
            // `.peek()`: this property is about state correctness, not notification — the
            // notification-channel split is covered by keyed-map.test.ts's dedicated tests.
            expect(km.get(item.id)?.peek()).toEqual(item);
          }
          const nextLiveIds = new Set(reference.map((i) => i.id));
          for (const id of liveIds) {
            if (!nextLiveIds.has(id)) expect(disposedKeys.has(id)).toBe(true);
          }
          liveIds = nextLiveIds;
        };
        assertMatches();

        for (const op of ops) {
          reference = applyOp(reference, op);
          // A fresh array of fresh objects every step — the naive-recompute shape a real `computed()`
          // source would produce — so this exercises keyedMap's own per-key Object.is detection
          // rather than the reference array's object identity doing the work.
          source.set(reference.map((item) => ({ ...item })));
          assertMatches();
        }
      }),
      // 25 ops x 200 runs stays well under a second (each step is a handful of Map operations plus,
      // for the mapper form, one owner effect per live key).
      { numRuns: 200 }
    );
  });
});
