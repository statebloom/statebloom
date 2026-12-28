// Coverage for the per-key incrementality combinator `keyedMap`. Every test here maps to one of
// the design decisions in packages/view/DESIGN.md, `keyed-map.ts`; that is the "why", this file is
// the "proof". Test 1 carries a sibling negative control: asserting only that the changed key's
// subscriber fired would also pass if every key were notified.
import { describe, expect, it } from 'vitest';
import { effect, onCleanup, signal, type Signal } from './signals.js';
import { keyedMap } from './keyed-map.js';

interface Item {
  readonly id: string;
  readonly value: number;
}

describe('keyedMap — per-key isolation, WITH the sibling negative control (AC1)', () => {
  it("changing one item notifies only that key's subscriber; sibling keys' subscribers do not fire", () => {
    // `b`/`c` keep the exact same object reference across both `source.set()` calls — matching how a
    // real reducer array-map (`items.map(i => i.id === id ? updated : i)`) behaves, and load-bearing
    // for this test: the default per-key `equals` is `Object.is`, so a sibling passed as a brand-new
    // object with identical fields would (correctly) count as "changed" and defeat the negative
    // control below for the wrong reason.
    const itemB: Item = { id: 'b', value: 2 };
    const itemC: Item = { id: 'c', value: 3 };
    const source = signal<Item[]>([{ id: 'a', value: 1 }, itemB, itemC]);
    const km = keyedMap(source, (item) => item.id);

    const runs = { a: 0, b: 0, c: 0 };
    // Each effect reads the key's signal (via `get`, which is untracked at the Map-lookup level —
    // but the returned signal itself tracks normally when read, see the module header). This is the
    // only way to observe per-key notification.
    const disposeA = effect(() => {
      km.get('a')?.();
      runs.a++;
    });
    const disposeB = effect(() => {
      km.get('b')?.();
      runs.b++;
    });
    const disposeC = effect(() => {
      km.get('c')?.();
      runs.c++;
    });
    expect(runs).toEqual({ a: 1, b: 1, c: 1 });

    source.set([{ id: 'a', value: 99 }, itemB, itemC]);

    // The claim under test.
    expect(runs.a).toBe(2);
    // The negative control: without it, a bug that notifies every key on every sync would pass this
    // test just by asserting `runs.a === 2`.
    expect(runs.b).toBe(1);
    expect(runs.c).toBe(1);

    disposeA();
    disposeB();
    disposeC();
  });
});

describe('keyedMap — structural change notifies the collection; value change does not (AC2)', () => {
  it('insert, remove, and reorder each notify keys(); a pure value change does not', () => {
    const source = signal<Item[]>([
      { id: 'a', value: 1 },
      { id: 'b', value: 2 },
    ]);
    const km = keyedMap(source, (item) => item.id);
    let structuralRuns = 0;
    let lastKeys: readonly string[] = [];
    const dispose = effect(() => {
      lastKeys = km.keys();
      structuralRuns++;
    });
    expect(structuralRuns).toBe(1);
    expect(lastKeys).toEqual(['a', 'b']);

    // Value-only change: must not notify the collection.
    source.set([
      { id: 'a', value: 99 },
      { id: 'b', value: 2 },
    ]);
    expect(structuralRuns).toBe(1);

    // Insert: must notify.
    source.set([
      { id: 'a', value: 99 },
      { id: 'b', value: 2 },
      { id: 'c', value: 3 },
    ]);
    expect(structuralRuns).toBe(2);
    expect(lastKeys).toEqual(['a', 'b', 'c']);

    // Remove: must notify.
    source.set([
      { id: 'a', value: 99 },
      { id: 'c', value: 3 },
    ]);
    expect(structuralRuns).toBe(3);
    expect(lastKeys).toEqual(['a', 'c']);

    // Reorder (same keys, different order): must notify — a reorder is structural.
    source.set([
      { id: 'c', value: 3 },
      { id: 'a', value: 99 },
    ]);
    expect(structuralRuns).toBe(4);
    expect(lastKeys).toEqual(['c', 'a']);

    dispose();
  });

  it('entries() carries the same structural-only notification and reflects source order', () => {
    const source = signal<Item[]>([{ id: 'a', value: 1 }]);
    const km = keyedMap(source, (item) => item.id);
    let runs = 0;
    const dispose = effect(() => {
      km.entries();
      runs++;
    });
    expect(runs).toBe(1);

    source.set([{ id: 'a', value: 2 }]); // value change only
    expect(runs).toBe(1);

    source.set([
      { id: 'b', value: 3 },
      { id: 'a', value: 2 },
    ]); // insert + reorder
    expect(runs).toBe(2);
    expect(km.entries().map((e) => e.key)).toEqual(['b', 'a']);

    dispose();
  });

  it('entries() reuses the same entry object per key across an unrelated structural rebuild', () => {
    const source = signal<Item[]>([
      { id: 'a', value: 1 },
      { id: 'b', value: 2 },
    ]);
    const km = keyedMap(source, (item) => item.id);
    const before = km.entries();
    const beforeA = before.find((e) => e.key === 'a');

    source.set([
      { id: 'a', value: 1 },
      { id: 'b', value: 2 },
      { id: 'c', value: 3 },
    ]);
    const after = km.entries();
    const afterA = after.find((e) => e.key === 'a');

    expect(afterA).toBe(beforeA); // same object reference, not rebuilt
  });
});

describe('keyedMap — disposal on key removal (AC3)', () => {
  it("removing a key runs the mapper's onCleanup and genuinely stops a nested effect it created", () => {
    const source = signal<Item[]>([
      { id: 'a', value: 1 },
      { id: 'b', value: 2 },
    ]);
    let cleanupRan = 0;
    let innerRuns = 0;
    const innerTrigger = signal(0);

    const km = keyedMap(
      source,
      (item) => item.id,
      (valueSignal, key) => {
        const innerDispose = effect(() => {
          innerTrigger();
          valueSignal();
          innerRuns++;
        });
        onCleanup(() => {
          cleanupRan++;
          innerDispose();
        });
        return key;
      }
    );

    expect(km.keys()).toEqual(['a', 'b']);
    expect(innerRuns).toBe(2); // one initial run per key's inner effect

    innerTrigger.set(1); // sanity: both inner effects are live
    expect(innerRuns).toBe(4);

    source.set([{ id: 'a', value: 1 }]); // remove 'b'
    expect(cleanupRan).toBe(1);
    expect(km.keys()).toEqual(['a']);

    const runsAfterRemoval = innerRuns;
    innerTrigger.set(2); // would wake both inner effects if 'b's were leaked
    expect(innerRuns).toBe(runsAfterRemoval + 1); // only 'a's fired — no leak
  });
});

describe('keyedMap — dispose()', () => {
  it("tears down the source-watching effect and every live key's owner scope", () => {
    const source = signal<Item[]>([
      { id: 'a', value: 1 },
      { id: 'b', value: 2 },
    ]);
    let cleanupCount = 0;
    const km = keyedMap(
      source,
      (item) => item.id,
      () => {
        onCleanup(() => cleanupCount++);
        return null;
      }
    );

    expect(cleanupCount).toBe(0);
    km.dispose();
    expect(cleanupCount).toBe(2);

    // The source effect is torn down: a later source write is not observed — asserted against
    // the post-dispose contract (empty), not a stale pre-dispose snapshot.
    source.set([
      { id: 'a', value: 1 },
      { id: 'b', value: 2 },
      { id: 'c', value: 3 },
    ]);
    expect(km.keys()).toEqual([]);
  });

  it('makes keys(), entries(), and get() agree — all empty — for a key that was live before dispose', () => {
    const source = signal<Item[]>([
      { id: 'a', value: 1 },
      { id: 'b', value: 2 },
    ]);
    const km = keyedMap(source, (item) => item.id);

    expect(km.keys()).toEqual(['a', 'b']); // sanity: live before dispose
    km.dispose();

    expect(km.keys()).toEqual([]);
    expect(km.entries()).toEqual([]);
    expect(km.get('a')).toBeUndefined();
    expect(km.get('b')).toBeUndefined();
  });

  it('is idempotent: a second dispose() does not throw and does not double-run mapper cleanups', () => {
    const source = signal<Item[]>([{ id: 'a', value: 1 }]);
    let cleanupCount = 0;
    const km = keyedMap(
      source,
      (item) => item.id,
      () => {
        onCleanup(() => cleanupCount++);
        return null;
      }
    );

    km.dispose();
    expect(cleanupCount).toBe(1);
    expect(() => km.dispose()).not.toThrow();
    expect(cleanupCount).toBe(1); // not re-run
    expect(km.keys()).toEqual([]);
    expect(km.entries()).toEqual([]);
  });

  it('notifies an effect still subscribed to entries(): it re-runs once and observes an empty collection', () => {
    const source = signal<Item[]>([
      { id: 'a', value: 1 },
      { id: 'b', value: 2 },
    ]);
    const km = keyedMap(source, (item) => item.id);
    let runs = 0;
    let lastEntries: ReadonlyArray<{ readonly key: string }> = [];
    const dispose = effect(() => {
      lastEntries = km.entries();
      runs++;
    });
    expect(runs).toBe(1);
    expect(lastEntries.map((e) => e.key)).toEqual(['a', 'b']);

    km.dispose();

    expect(runs).toBe(2); // re-ran exactly once, on the empty-out write
    expect(lastEntries).toEqual([]);

    dispose();
  });
});

describe('keyedMap — duplicate keys throw', () => {
  it('throws a plain Error naming the duplicated key, on initial construction', () => {
    const source = signal<Item[]>([
      { id: 'a', value: 1 },
      { id: 'a', value: 2 },
    ]);
    expect(() => keyedMap(source, (item) => item.id)).toThrow(/duplicate key a/);
  });

  it('throws when a later source update introduces a duplicate', () => {
    const source = signal<Item[]>([
      { id: 'a', value: 1 },
      { id: 'b', value: 2 },
    ]);
    keyedMap(source, (item) => item.id);
    expect(() =>
      source.set([
        { id: 'a', value: 1 },
        { id: 'a', value: 3 },
      ])
    ).toThrow(/duplicate key a/);
  });
});

describe('keyedMap — options.equals', () => {
  it('a source that rebuilds item objects but is equal under a custom equals does not notify that key', () => {
    const source = signal<Item[]>([{ id: 'a', value: 1 }]);
    const km = keyedMap(source, (item) => item.id, {
      equals: (x, y) => x.value === y.value,
    });
    let runs = 0;
    const dispose = effect(() => {
      km.get('a')?.();
      runs++;
    });
    expect(runs).toBe(1);

    // A brand-new object reference, but equal under the custom `equals`.
    source.set([{ id: 'a', value: 1 }]);
    expect(runs).toBe(1);

    source.set([{ id: 'a', value: 2 }]);
    expect(runs).toBe(2);

    dispose();
  });
});

describe('keyedMap — get(key) is untracked (module header)', () => {
  it("reading via get() from inside an effect does not subscribe it to that key's value", () => {
    const source = signal<Item[]>([{ id: 'a', value: 1 }]);
    const km = keyedMap(source, (item) => item.id);
    let runs = 0;
    const dispose = effect(() => {
      km.get('a'); // deliberately not calling the returned signal — untracked lookup only
      runs++;
    });
    expect(runs).toBe(1);

    source.set([{ id: 'a', value: 2 }]);
    expect(runs).toBe(1); // no structural change and no tracked value read: effect stays put

    dispose();
  });
});

describe('keyedMap — a cleanup of a removed key reads and writes signals', () => {
  it('a cleanup that counts down a signal it reads removes the key without a cycle error', () => {
    const live = signal(0);
    const source = signal<Item[]>([
      { id: 'a', value: 1 },
      { id: 'b', value: 2 },
    ]);
    const km = keyedMap(
      source,
      (item) => item.id,
      (_value, key) => {
        live.set(live.peek() + 1);
        onCleanup(() => live.set(live() - 1));
        return key;
      }
    );
    source.set([{ id: 'a', value: 1 }]);
    expect(km.keys()).toEqual(['a']);
    expect(km.get('b')).toBeUndefined();
    expect(live()).toBe(1);
    km.dispose();
    expect(live()).toBe(0);
  });
});

describe('keyedMap — a mapper or a cleanup that throws strands no key', () => {
  const items = (...ids: string[]): Item[] => ids.map((id, value) => ({ id, value }));

  /** A map whose mapper logs each key's cleanup, and throws for a key in `failing`; the cleanup of
   * `badCleanup` throws. */
  const logged = (source: Signal<Item[]>, failing: Set<string>, badCleanup?: string) => {
    const released: string[] = [];
    const build = () =>
      keyedMap(
        source,
        (item) => item.id,
        (_value, key) => {
          onCleanup(() => {
            released.push(key);
            if (key === badCleanup) throw new Error(`cleanup ${key}`);
          });
          if (failing.has(key)) throw new Error(`mapper ${key}`);
          return key;
        }
      );
    return { build, released };
  };

  it('a mapper that throws on the last item of the first sync releases every earlier item', () => {
    const { build, released } = logged(signal(items('a', 'b', 'c')), new Set(['c']));
    expect(build).toThrow('mapper c');
    expect(released.toSorted()).toEqual(['a', 'b', 'c']);
  });

  it('an effect woken by the first sync that throws releases every item', () => {
    const count = signal(0);
    const stop = effect(() => {
      if (count() > 0) throw new Error('watcher');
    });
    const released: string[] = [];
    expect(() =>
      keyedMap(
        signal(items('a', 'b')),
        (item) => item.id,
        (_value, key) => {
          count.set(count.peek() + 1);
          onCleanup(() => released.push(key));
        }
      )
    ).toThrow('watcher');
    expect(released).toEqual(['a', 'b']);
    stop();
  });

  it('dispose() with a throwing cleanup releases the other keys, empties the map and rethrows', () => {
    const { build, released } = logged(signal(items('a', 'b', 'c')), new Set(), 'a');
    const km = build();
    expect(() => km.dispose()).toThrow('cleanup a');
    expect(released).toEqual(['a', 'b', 'c']);
    expect(km.keys()).toEqual([]);
    expect(km.get('b')).toBeUndefined();
  });

  it('a removal with a throwing cleanup completes the update and rethrows', () => {
    const source = signal(items('a', 'b', 'c'));
    const { build, released } = logged(source, new Set(), 'a');
    const km = build();
    expect(() => source.set(items('c', 'd'))).toThrow('cleanup a');
    expect(released).toEqual(['a', 'b']);
    expect(km.entries().map((entry) => entry.key)).toEqual(['c', 'd']);
    expect(km.get('a')).toBeUndefined();
    km.dispose();
  });

  it('a mapper that throws on an update leaves the map as it was, and the next update is complete', () => {
    const source = signal(items('a', 'b'));
    const failing = new Set(['d']);
    const { build, released } = logged(source, failing);
    const km = build();
    expect(() => source.set(items('b', 'c', 'd'))).toThrow('mapper d');
    expect(released.toSorted()).toEqual(['c', 'd']); // the new keys only
    expect(km.keys()).toEqual(['a', 'b']);
    expect(km.get('a')).toBe('a');
    expect(km.get('c')).toBeUndefined();

    failing.clear();
    released.length = 0;
    source.set(items('b', 'c', 'd'));
    expect(released).toEqual(['a']);
    expect(km.entries().map((entry) => entry.value)).toEqual(['b', 'c', 'd']);
    km.dispose();
  });
});
