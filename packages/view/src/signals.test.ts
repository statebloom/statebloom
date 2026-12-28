import { describe, expect, it, vi } from 'vitest';
import type { Computed, ReadonlySignal, Signal } from './signals.js';
import {
  ReactiveCycleError,
  batch,
  computed,
  effect,
  getNodeName,
  inspectNode,
  on,
  onCleanup,
  readonly,
  signal,
  unowned,
  untrack,
} from './signals.js';

describe('signal core', () => {
  it('runs an effect immediately and on each change', () => {
    const a = signal(1);
    const seen: number[] = [];
    effect(() => void seen.push(a()));
    a.set(2);
    a.set(3);
    expect(seen).toEqual([1, 2, 3]);
  });

  it('does not re-run when set to an equal value (Object.is)', () => {
    const a = signal(1);
    const spy = vi.fn(() => void a());
    effect(spy);
    a.set(1);
    expect(spy).toHaveBeenCalledTimes(1);
  });

  it('is fine-grained: a write re-runs only the effects that read that signal', () => {
    const a = signal(0);
    const b = signal(0);
    const aRuns = vi.fn(() => void a());
    const bRuns = vi.fn(() => void b());
    effect(aRuns);
    effect(bRuns);
    expect(aRuns).toHaveBeenCalledTimes(1);
    expect(bRuns).toHaveBeenCalledTimes(1);

    a.set(1); // only the `a` effect should re-run
    expect(aRuns).toHaveBeenCalledTimes(2);
    expect(bRuns).toHaveBeenCalledTimes(1);
  });

  it('dispose detaches the effect from further updates', () => {
    const a = signal(0);
    const spy = vi.fn(() => void a());
    const dispose = effect(spy);
    a.set(1);
    dispose();
    a.set(2);
    expect(spy).toHaveBeenCalledTimes(2); // initial + one update, none after dispose
  });

  it('does not run an effect disposed by another effect during the same notification', () => {
    const a = signal(0);
    const bSpy = vi.fn();
    let disposeB: () => void = () => {};
    effect(() => {
      if (a() > 0) disposeB();
    });
    disposeB = effect(() => {
      a();
      bSpy();
    });
    bSpy.mockClear(); // drop each effect's initial run, isolating the notification triggered below

    a.set(1); // A runs first (subscribed first), disposes B before B's turn in the same flush

    expect(bSpy).not.toHaveBeenCalled();
  });

  it('isolates effect errors: one throwing effect does not block its siblings', () => {
    const a = signal(0);
    const e2 = vi.fn();
    const e3 = vi.fn();
    effect(() => {
      if (a() > 0) throw new Error('boom');
    });
    effect(() => {
      a();
      e2();
    });
    effect(() => {
      a();
      e3();
    });
    e2.mockClear();
    e3.mockClear();

    expect(() => a.set(1)).toThrow('boom');
    expect(e2).toHaveBeenCalledTimes(1);
    expect(e3).toHaveBeenCalledTimes(1);
  });

  it('aggregates multiple effect errors from the same notification', () => {
    const a = signal(0);
    effect(() => {
      if (a() > 0) throw new Error('first');
    });
    effect(() => {
      if (a() > 0) throw new Error('second');
    });

    expect(() => a.set(1)).toThrow(AggregateError);
  });

  it('re-runs an effect on later writes after its body threw once (direct dep)', () => {
    const a = signal(0);
    let runs = 0;
    effect(() => {
      runs += 1;
      if (a() === 1) throw new Error('boom');
    });
    expect(runs).toBe(1);

    expect(() => a.set(1)).toThrow('boom'); // second run throws
    expect(runs).toBe(2);

    a.set(2); // a throwing run must not wedge the effect forever
    expect(runs).toBe(3);
  });

  it('re-runs an effect on later writes after its body threw once (via a computed)', () => {
    const src = signal(0);
    const derived = computed(() => src() + 1);
    let runs = 0;
    effect(() => {
      runs += 1;
      if (derived() === 2) throw new Error('boom'); // trips when src === 1
    });
    expect(runs).toBe(1); // initial: derived() === 1

    // The change arrives through the computed: the effect is coloured CHECK, `verifySources`
    // promotes it to DIRTY, then its body runs and throws.
    expect(() => src.set(1)).toThrow('boom');
    expect(runs).toBe(2);

    src.set(2); // derived() === 3: the CHECK-path effect must reschedule, not stay wedged
    expect(runs).toBe(3);
  });

  it("a throw on an effect's FIRST run leaves no subscribed zombie", () => {
    const sig = signal(0);
    // The first run reads `sig` then throws — the creation call itself must throw...
    expect(() =>
      effect(() => {
        sig();
        throw new Error('first-run boom');
      })
    ).toThrow('first-run boom');
    // ...and must not leave the reaction subscribed: a later write must not re-run/re-throw the
    // zombie.
    expect(() => sig.set(1)).not.toThrow();
  });

  it('runs the returned cleanup before each re-run, and on dispose', () => {
    const a = signal(0);
    const events: string[] = [];
    const dispose = effect(() => {
      const current = a();
      events.push(`run:${current}`);
      return () => events.push(`cleanup:${current}`);
    });
    expect(events).toEqual(['run:0']);

    a.set(1);
    expect(events).toEqual(['run:0', 'cleanup:0', 'run:1']);

    dispose();
    expect(events).toEqual(['run:0', 'cleanup:0', 'run:1', 'cleanup:1']);

    a.set(2); // disposed: no further runs, no further cleanups
    expect(events).toEqual(['run:0', 'cleanup:0', 'run:1', 'cleanup:1']);
  });

  it('does not require a cleanup return value', () => {
    const a = signal(0);
    const spy = vi.fn();
    effect(() => {
      a();
      spy();
    });
    a.set(1);
    expect(spy).toHaveBeenCalledTimes(2);
  });

  it('peek reads without subscribing', () => {
    const a = signal(0);
    const spy = vi.fn(() => {
      a.peek();
    });
    effect(spy);
    a.set(1);
    expect(spy).toHaveBeenCalledTimes(1); // peek did not create a dependency
  });

  it('prunes stale dependencies across runs', () => {
    const toggle = signal(true);
    const a = signal('a');
    const b = signal('b');
    const spy = vi.fn(() => void (toggle() ? a() : b()));
    effect(spy);
    expect(spy).toHaveBeenCalledTimes(1);

    toggle.set(false); // now reads b, not a
    expect(spy).toHaveBeenCalledTimes(2);
    a.set('a2'); // a is no longer a dependency
    expect(spy).toHaveBeenCalledTimes(2);
    b.set('b2'); // b is
    expect(spy).toHaveBeenCalledTimes(3);
  });
});

describe('computed', () => {
  it('derives a value from signals and updates on change', () => {
    const a = signal(2);
    const doubled = computed(() => a() * 2);
    expect(doubled()).toBe(4);
    a.set(5);
    expect(doubled()).toBe(10);
  });

  it('is lazy: does not compute until read, and only recomputes when dirty', () => {
    const a = signal(1);
    const spy = vi.fn(() => a() * 2);
    const c = computed(spy);
    expect(spy).not.toHaveBeenCalled(); // pull-based: no work at creation

    expect(c()).toBe(2);
    expect(spy).toHaveBeenCalledTimes(1);
    expect(c()).toBe(2); // memoized read, no recompute
    expect(spy).toHaveBeenCalledTimes(1);

    a.set(3);
    expect(spy).toHaveBeenCalledTimes(1); // marked dirty, not recomputed yet
    expect(c()).toBe(6);
    expect(spy).toHaveBeenCalledTimes(2);
  });

  it('is auto-tracked as a dependency by an effect', () => {
    const a = signal(1);
    const c = computed(() => a() + 1);
    const seen: number[] = [];
    effect(() => void seen.push(c()));
    a.set(4);
    expect(seen).toEqual([2, 5]);
  });

  it('does not notify subscribers when the recomputed value is unchanged (Object.is)', () => {
    const n = signal(1);
    const isPositive = computed(() => n() > 0);
    const spy = vi.fn(() => void isPositive());
    effect(spy);
    expect(spy).toHaveBeenCalledTimes(1);

    n.set(2); // computed stays `true`
    expect(spy).toHaveBeenCalledTimes(1); // downstream effect not re-run

    n.set(-1); // computed flips to `false`
    expect(spy).toHaveBeenCalledTimes(2);
  });

  it('dispose detaches the computed from its dependencies', () => {
    const a = signal(1);
    const spy = vi.fn(() => a() * 2);
    const c = computed(spy);
    expect(c()).toBe(2);
    c.dispose();
    a.set(5);
    expect(c()).toBe(2); // stale: detached, no recompute path from `a`
    expect(spy).toHaveBeenCalledTimes(1);
  });

  it('dispose sticks even when the node was dirtied before dispose', () => {
    const a = signal(1);
    const spy = vi.fn(() => a() * 2);
    const c = computed(spy);
    expect(c()).toBe(2); // computes once
    a.set(5); // colors c DIRTY while still linked to `a`
    c.dispose();
    expect(c()).toBe(2); // stale — must not recompute/resubscribe
    expect(spy).toHaveBeenCalledTimes(1);
    a.set(7);
    expect(c()).toBe(2); // still stale
    expect(spy).toHaveBeenCalledTimes(1);
  });
});

describe('batch', () => {
  it('coalesces multiple writes into a single effect flush', () => {
    const a = signal(1);
    const b = signal(2);
    const spy = vi.fn(() => void (a() + b()));
    effect(spy);
    expect(spy).toHaveBeenCalledTimes(1);

    batch(() => {
      a.set(10);
      b.set(20);
    });
    expect(spy).toHaveBeenCalledTimes(2); // one flush for two writes
  });

  it('does not change eager behavior outside a batch', () => {
    const a = signal(1);
    const spy = vi.fn(() => void a());
    effect(spy);
    a.set(2);
    a.set(3);
    expect(spy).toHaveBeenCalledTimes(3); // still synchronous per write
  });

  it('only flushes when the outermost batch exits (nesting)', () => {
    const a = signal(0);
    const spy = vi.fn(() => void a());
    effect(spy);
    batch(() => {
      a.set(1);
      batch(() => {
        a.set(2);
      });
      expect(spy).toHaveBeenCalledTimes(1); // inner batch did not flush
    });
    expect(spy).toHaveBeenCalledTimes(2);
  });

  it('returns the callback result', () => {
    expect(batch(() => 42)).toBe(42);
  });
});

describe('untrack', () => {
  it('reads a signal without creating a dependency', () => {
    const a = signal(1);
    const spy = vi.fn(() => {
      untrack(() => a());
    });
    effect(spy);
    a.set(2);
    expect(spy).toHaveBeenCalledTimes(1); // no dependency was created
  });

  it('returns the callback result', () => {
    const a = signal(7);
    expect(untrack(() => a())).toBe(7);
  });
});

describe('diamond / glitch freedom', () => {
  it('updates a diamond graph exactly once when the shared source is set once in a batch', () => {
    const source = signal(1);
    const left = computed(() => source() + 1);
    const right = computed(() => source() + 10);
    const sumRuns = vi.fn(() => left() + right());
    const sum = computed(sumRuns);

    const seen: number[] = [];
    effect(() => void seen.push(sum()));
    expect(seen).toEqual([13]); // (1+1) + (1+10)
    expect(sumRuns).toHaveBeenCalledTimes(1);

    batch(() => source.set(2));

    expect(seen).toEqual([13, 15]); // (2+1) + (2+10), fired exactly once more
    expect(sumRuns).toHaveBeenCalledTimes(2); // no redundant recomputation of the join
  });
});

describe('self-reference re-entrancy', () => {
  it('throws when an effect writes to a signal it is currently reading', () => {
    const s = signal(0);
    expect(() => effect(() => s.set(s() + 1))).toThrow(ReactiveCycleError);
  });

  it('throws when a computed reads itself during its own computation', () => {
    const c = computed((): number => c() + 1);
    expect(() => c()).toThrow(ReactiveCycleError);
  });

  // Beyond a computed reading itself, an indirect/mutual cycle across two or more computeds
  // (A→B→A, A→B→C→A) must throw ReactiveCycleError rather than overflow the stack with a
  // `RangeError: Maximum call stack size exceeded`.
  it('throws (not stack-overflows) on a 2-hop mutual cycle between two computeds', () => {
    // oxlint-disable-next-line prefer-const -- b's closure captures a before a is assigned
    let a: Computed<number>;
    const b: Computed<number> = computed(() => a() + 1);
    a = computed(() => b() + 1);
    expect(() => a()).toThrow(ReactiveCycleError);
    // From the other entry point too — reading b first must also be caught, not hang.
    expect(() => b()).toThrow(ReactiveCycleError);
  });

  it('throws (not stack-overflows) on a 3-hop cycle A→B→C→A', () => {
    // oxlint-disable-next-line prefer-const -- closures capture nodes assigned below
    let a: Computed<number>;
    // oxlint-disable-next-line prefer-const
    let b: Computed<number>;
    const c: Computed<number> = computed(() => a() + 1);
    b = computed(() => c() + 1);
    a = computed(() => b() + 1);
    expect(() => a()).toThrow(ReactiveCycleError);
  });

  it('throws (not stack-overflows) on a 4-hop cycle A→B→C→D→A', () => {
    // oxlint-disable-next-line prefer-const
    let a: Computed<number>;
    // oxlint-disable-next-line prefer-const
    let b: Computed<number>;
    // oxlint-disable-next-line prefer-const
    let c: Computed<number>;
    const d: Computed<number> = computed(() => a() + 1);
    c = computed(() => d() + 1);
    b = computed(() => c() + 1);
    a = computed(() => b() + 1);
    expect(() => a()).toThrow(ReactiveCycleError);
  });

  it('names a node in the cycle in the indirect-cycle error message', () => {
    // oxlint-disable-next-line prefer-const
    let a: Computed<number>;
    const b: Computed<number> = computed(() => a() + 1, { name: 'b' });
    a = computed(() => b() + 1, { name: 'a' });
    // The message names the re-entered producer and the observer that closed the loop.
    expect(() => a()).toThrow(/computed "[ab]"/);
  });

  // A legitimate deep but acyclic chain must not trip the on-stack flag: each node's flag is
  // scoped to its own fn() call, reset by finally before the next node up reads it.
  it('does not throw on a deep (6-level) acyclic chain, and each node computes once', () => {
    const src = signal(1);
    const spies = Array.from({ length: 6 }, () => vi.fn());
    let prev: () => number = src;
    const chain: Array<() => number> = [];
    for (let i = 0; i < 6; i++) {
      const below = prev;
      const spy = spies[i];
      const c = computed(() => {
        spy?.();
        return below() + 1;
      });
      chain.push(c);
      prev = c;
    }
    const top = chain[5];
    expect(top?.()).toBe(7); // 1 + 6
    for (const spy of spies) expect(spy).toHaveBeenCalledTimes(1);
  });

  // A diamond (two paths converging on one node) reads a mid-recompute ancestor twice within one
  // pull; the flag must not misread that convergence as a cycle.
  it('does not throw on a diamond, and settles glitch-free after a write', () => {
    const src = signal(1);
    const a = computed(() => src() + 1);
    const b = computed(() => src() + 2);
    const d = computed(() => a() + b());
    expect(d()).toBe(5); // (1+1) + (1+2)
    src.set(10);
    expect(d()).toBe(23); // (10+1) + (10+2)
  });
});

describe('named nodes', () => {
  it('getNodeName returns undefined for a signal/computed/effect with no name given', () => {
    const s = signal(0);
    const c = computed(() => s());
    const dispose = effect(() => void s());
    expect(getNodeName(s)).toBeUndefined();
    expect(getNodeName(c)).toBeUndefined();
    expect(getNodeName(dispose)).toBeUndefined();
    dispose();
  });

  it('getNodeName returns the name given via options.name', () => {
    const s = signal(0, { name: 'counter' });
    const c = computed(() => s(), { name: 'doubled' });
    const dispose = effect(() => void s(), { name: 'logger' });
    expect(getNodeName(s)).toBe('counter');
    expect(getNodeName(c)).toBe('doubled');
    expect(getNodeName(dispose)).toBe('logger');
    dispose();
  });

  it('getNodeName returns undefined for a handle unrelated to any node', () => {
    expect(getNodeName({})).toBeUndefined();
  });

  it("an unnamed effect self-write cycle reproduces today's exact error wording", () => {
    const s = signal(0);
    expect(() => effect(() => s.set(s() + 1))).toThrow(
      'effect wrote to a signal it reads, during its own run'
    );
  });

  it('a named effect self-write cycle names the offending effect', () => {
    const s = signal(0);
    expect(() => effect(() => s.set(s() + 1), { name: 'incrementer' })).toThrow(
      'effect "incrementer" wrote to a signal it reads, during its own run'
    );
  });

  it("an unnamed computed self-read cycle reproduces today's exact error wording", () => {
    const c = computed((): number => c() + 1);
    expect(() => c()).toThrow('computed read itself during its own computation');
  });

  it('a named computed self-read cycle names the offending computed', () => {
    const c = computed((): number => c() + 1, { name: 'total' });
    expect(() => c()).toThrow('computed "total" read itself during its own computation');
  });

  it("an unnamed aggregated notification error reproduces today's exact wording", () => {
    const a = signal(0);
    effect(() => {
      if (a() > 0) throw new Error('first');
    });
    effect(() => {
      if (a() > 0) throw new Error('second');
    });

    expect(() => a.set(1)).toThrow('2 effects threw during signal notification');
  });

  it('a named aggregated notification error lists the offending effect names', () => {
    const a = signal(0);
    effect(
      () => {
        if (a() > 0) throw new Error('first');
      },
      { name: 'validator' }
    );
    effect(
      () => {
        if (a() > 0) throw new Error('second');
      },
      { name: 'persister' }
    );

    expect(() => a.set(1)).toThrow(
      '2 effects threw during signal notification (effects: validator, persister)'
    );
  });
});

describe('readonly', () => {
  it('reads the current value and reflects later writes', () => {
    const a = signal(1);
    const view = readonly(a);
    expect(view()).toBe(1);
    a.set(2);
    expect(view()).toBe(2);
  });

  it('peeks without subscribing', () => {
    const a = signal(1);
    const view = readonly(a);
    const spy = vi.fn(() => void view.peek());
    effect(spy);
    a.set(2);
    expect(spy).toHaveBeenCalledTimes(1); // peek did not create a dependency
  });

  it('subscribes the current effect through the wrapper, same as reading the signal directly', () => {
    const a = signal(1);
    const view = readonly(a);
    const seen: number[] = [];
    effect(() => void seen.push(view()));
    a.set(2);
    expect(seen).toEqual([1, 2]);
  });

  it('has no set method, even via runtime introspection', () => {
    const a = signal(1);
    const view = readonly(a);
    expect('set' in view).toBe(false);
  });
});

describe('on', () => {
  it('re-runs only when a listed dep changes, not on an unrelated read inside fn', () => {
    const dep = signal(1);
    const other = signal('unrelated');
    const calls: Array<{ input: number; prev: number | undefined }> = [];
    effect(
      on(dep, (input, prev) => {
        other(); // read inside fn's body — must not become a tracked dependency
        calls.push({ input, prev });
      })
    );
    expect(calls).toEqual([{ input: 1, prev: undefined }]);

    other.set('changed'); // not a listed dep: must not trigger a re-run
    expect(calls).toEqual([{ input: 1, prev: undefined }]);

    dep.set(2); // listed dep: must trigger a re-run
    expect(calls).toEqual([
      { input: 1, prev: undefined },
      { input: 2, prev: 1 },
    ]);
  });

  it('reads an array of deps in order and passes prevInput as an array', () => {
    const a = signal(1);
    const b = signal(10);
    const calls: Array<{ input: readonly number[]; prev: readonly number[] | undefined }> = [];
    effect(
      on([a, b], (input, prev) => {
        calls.push({ input, prev });
      })
    );
    expect(calls).toEqual([{ input: [1, 10], prev: undefined }]);

    a.set(2);
    expect(calls).toEqual([
      { input: [1, 10], prev: undefined },
      { input: [2, 10], prev: [1, 10] },
    ]);
  });

  it('defer:true skips exactly the first invocation, still establishing the dependency subscription', () => {
    const dep = signal(1);
    const spy = vi.fn();
    effect(on(dep, spy, { defer: true }));
    expect(spy).not.toHaveBeenCalled(); // first run suppressed

    dep.set(2); // subscription was established despite the suppressed first call
    expect(spy).toHaveBeenCalledTimes(1);
    expect(spy).toHaveBeenCalledWith(2, 1);
  });
});

describe('equals option', () => {
  it('signal: default (no options) behavior is unchanged — Object.is semantics', () => {
    const a = signal(1);
    const spy = vi.fn(() => void a());
    effect(spy);
    a.set(1); // Object.is-equal: no notification
    expect(spy).toHaveBeenCalledTimes(1);
    a.set(2);
    expect(spy).toHaveBeenCalledTimes(2);
  });

  it('signal: a custom equals suppresses notification when it reports values equal', () => {
    const a = signal({ id: 1 }, { equals: (x, y) => x.id === y.id });
    const spy = vi.fn(() => void a());
    effect(spy);

    a.set({ id: 1 }); // different object identity, but equals() says equal
    expect(spy).toHaveBeenCalledTimes(1);

    a.set({ id: 2 }); // equals() says different
    expect(spy).toHaveBeenCalledTimes(2);
  });

  it('signal: equals:false always notifies, even for Object.is-identical values', () => {
    const arr = [1, 2, 3];
    const a = signal(arr, { equals: false });
    const spy = vi.fn(() => void a());
    effect(spy);

    a.set(arr); // same reference, would be Object.is-equal — must still notify
    expect(spy).toHaveBeenCalledTimes(2);
  });

  it('computed: default (no options) behavior is unchanged — Object.is semantics', () => {
    const n = signal(1);
    const c = computed(() => n() > 0);
    const spy = vi.fn(() => void c());
    effect(spy);
    n.set(2); // computed stays true: no downstream notification
    expect(spy).toHaveBeenCalledTimes(1);
    n.set(-1);
    expect(spy).toHaveBeenCalledTimes(2);
  });

  it('computed: a custom equals suppresses notification when it reports values equal', () => {
    const n = signal(1);
    const c = computed(() => ({ id: n() }), { equals: (x, y) => x.id === y.id });
    const spy = vi.fn(() => void c());
    effect(spy);

    n.set(1); // recompute yields a new object with the same id — equals() says equal
    expect(spy).toHaveBeenCalledTimes(1);

    n.set(2);
    expect(spy).toHaveBeenCalledTimes(2);
  });

  it('computed: equals:false always notifies downstream, even for Object.is-identical recomputes', () => {
    const shared = { count: 0 };
    const n = signal(0);
    const c = computed(
      () => {
        n();
        return shared; // always the same reference
      },
      { equals: false }
    );
    const spy = vi.fn(() => void c());
    effect(spy);

    n.set(1); // recompute returns the same reference, but equals:false forces notification
    expect(spy).toHaveBeenCalledTimes(2);
  });
});

describe('onCleanup (scope-general)', () => {
  it('a helper called from inside an effect body can register its own cleanup, which fires on re-run', () => {
    const a = signal(0);
    const events: string[] = [];
    function useHelper(tag: string): void {
      onCleanup(() => events.push(`helper-cleanup:${tag}`));
    }
    effect(() => {
      const current = a();
      useHelper(`v${current}`);
    });
    expect(events).toEqual([]);

    a.set(1);
    expect(events).toEqual(['helper-cleanup:v0']);

    a.set(2);
    expect(events).toEqual(['helper-cleanup:v0', 'helper-cleanup:v1']);
  });

  it('nested helper calls all register and all fire, in registration order', () => {
    const a = signal(0);
    const events: string[] = [];
    function inner(): void {
      onCleanup(() => events.push('inner'));
    }
    function outer(): void {
      onCleanup(() => events.push('outer-first'));
      inner();
      onCleanup(() => events.push('outer-second'));
    }
    effect(() => {
      a();
      outer();
    });
    a.set(1);
    expect(events).toEqual(['outer-first', 'inner', 'outer-second']);
  });

  it('composes with a returned cleanup function: onCleanup-registered cleanups run first, then the return value', () => {
    const a = signal(0);
    const events: string[] = [];
    effect(() => {
      const current = a();
      onCleanup(() => events.push(`registered:${current}`));
      return () => events.push(`returned:${current}`);
    });
    a.set(1);
    expect(events).toEqual(['registered:0', 'returned:0']);
  });

  it('fires registered cleanups on dispose()', () => {
    const a = signal(0);
    const events: string[] = [];
    const dispose = effect(() => {
      const current = a();
      onCleanup(() => events.push(`dispose-cleanup:${current}`));
    });
    dispose();
    expect(events).toEqual(['dispose-cleanup:0']);
  });

  it('computed: registered cleanups run before the next recompute and on dispose', () => {
    const a = signal(0);
    const events: string[] = [];
    const c = computed(() => {
      const current = a();
      onCleanup(() => events.push(`computed-cleanup:${current}`));
      return current * 2;
    });
    expect(c()).toBe(0);
    expect(events).toEqual([]);

    a.set(1);
    expect(c()).toBe(2);
    expect(events).toEqual(['computed-cleanup:0']);

    c.dispose();
    expect(events).toEqual(['computed-cleanup:0', 'computed-cleanup:1']);
  });

  it('throws when called outside any tracked scope', () => {
    expect(() => onCleanup(() => {})).toThrow();
  });

  it('composes with on(): onCleanup() called from inside an on()-wrapped body attaches to the enclosing effect, and reads inside the body still stay untracked', () => {
    // on() runs its callback via untrack() (to avoid over-tracking reads made in the body).
    // onCleanup() inside an on()-wrapped body must still find the enclosing running effect rather
    // than throw "outside a tracked scope".
    const dep = signal(1);
    const other = signal('unrelated');
    const events: string[] = [];
    effect(
      on(dep, (input) => {
        other(); // read inside the on()-wrapped body — must still not become a tracked dependency
        onCleanup(() => events.push(`cleanup:${input}`));
      })
    );
    expect(events).toEqual([]); // no re-run yet, nothing to clean up

    expect(() => other.set('changed')).not.toThrow(); // not a listed dep: no re-run
    expect(events).toEqual([]);

    expect(() => dep.set(2)).not.toThrow(); // listed dep: re-runs, cleaning up the prior run
    expect(events).toEqual(['cleanup:1']);
  });

  it('a direct untrack() call inside a tracked scope still lets onCleanup() attach, both during and after the untrack() block', () => {
    // Symmetric case to the on()+onCleanup() test above, using untrack() directly rather
    // than through on(): "which reaction is this cleanup for" must resolve the same way whether
    // onCleanup() is called from inside the untracked callback or from the tracked code around it.
    const a = signal(0);
    const events: string[] = [];
    effect(() => {
      const current = a();
      untrack(() => {
        onCleanup(() => events.push(`inside-untrack:${current}`));
      });
      onCleanup(() => events.push(`after-untrack:${current}`));
    });
    expect(events).toEqual([]);

    a.set(1);
    expect(events).toEqual(['inside-untrack:0', 'after-untrack:0']);
  });
});

describe('.get() alias', () => {
  it('signal.get() reads and subscribes exactly like calling the signal directly', () => {
    const a = signal(1);
    expect(a.get()).toBe(1);
    const seen: number[] = [];
    effect(() => void seen.push(a.get()));
    a.set(2);
    expect(seen).toEqual([1, 2]);
  });

  it('computed.get() reads and subscribes exactly like calling it directly', () => {
    const a = signal(2);
    const doubled = computed(() => a() * 2);
    expect(doubled.get()).toBe(4);
    const seen: number[] = [];
    effect(() => void seen.push(doubled.get()));
    a.set(5);
    expect(seen).toEqual([4, 10]);
  });

  it('readonly view .get() reads and subscribes exactly like calling it directly', () => {
    const a = signal(1);
    const view = readonly(a);
    expect(view.get()).toBe(1);
    const seen: number[] = [];
    effect(() => void seen.push(view.get()));
    a.set(2);
    expect(seen).toEqual([1, 2]);
  });
});

describe('flush ordering and bounded drain', () => {
  it('runs effects queued by a nested write after those already queued (FIFO)', () => {
    const a = signal(0);
    const b = signal(0);
    const order: string[] = [];
    const disposers = [
      effect(() => {
        const v = a();
        order.push('E1');
        b.set(v);
      }),
      effect(() => {
        a();
        order.push('E2');
      }),
      effect(() => {
        b();
        order.push('E3');
      }),
    ];
    try {
      order.length = 0;
      a.set(1);
      expect(order).toEqual(['E1', 'E2', 'E3']);
    } finally {
      for (const dispose of disposers) dispose();
    }
  });

  it('abort leaves effects that read a computed recoverable', () => {
    const a = signal(0);
    const b = signal(0);
    const guard = signal(false);
    const c = computed(() => a() * 2);
    const seen: number[] = [];
    const disposers = [
      effect(
        () => {
          const v = a();
          if (guard()) b.set(v + 1);
        },
        { name: 'E1' }
      ),
      effect(
        () => {
          const v = b();
          if (guard()) a.set(v + 1);
        },
        { name: 'E2' }
      ),
      // X is not part of the cycle and reads only the computed.
      effect(() => void seen.push(c()), { name: 'X' }),
    ];
    try {
      // Start the cycle from a later write rather than from effect() creation: a mutual-write pair
      // that cycles while one of them is being created throws there instead, and this test is about
      // the queue left behind by a flush that was aborted by the wave bound.
      expect(() => guard.set(true)).toThrow(ReactiveCycleError);
      guard.set(false); // breaks the cycle; this write also drains the leftover queue
      seen.length = 0;
      a.set(7); // ordinary write: X must see c() === 14
      expect(seen).toEqual([14]);
    } finally {
      for (const dispose of disposers) dispose(); // removes leftovers from the module-level `pending`
    }
  });

  it('the next test is unaffected by the previous one', () => {
    const s = signal(0);
    const seen: number[] = [];
    const dispose = effect(() => void seen.push(s()));
    try {
      s.set(1);
      expect(seen).toEqual([0, 1]);
    } finally {
      dispose();
    }
  });

  it('settles a 3,000-hop effect→set→effect chain without overflowing the stack', () => {
    const hops = 3000;
    const sigs = Array.from({ length: hops + 1 }, () => signal(0));
    const disposers = Array.from({ length: hops }, (_, i) =>
      effect(() => {
        sigs[i + 1]!.set(sigs[i]!());
      })
    );
    try {
      sigs[0]!.set(1);
      expect(sigs[hops]!.peek()).toBe(1);
    } finally {
      for (const dispose of disposers) dispose();
    }
  });

  it('aggregates a write-then-throw effect and a throwing sibling into one AggregateError', () => {
    const a = signal(0);
    const b = signal(0);
    const disposers = [
      effect(
        () => {
          const v = a();
          if (v === 0) return;
          b.set(v);
          throw new Error('writer failed');
        },
        { name: 'writer' }
      ),
      effect(
        () => {
          if (a() !== 0) throw new Error('sibling failed');
        },
        { name: 'sibling' }
      ),
    ];
    try {
      let caught: unknown;
      try {
        a.set(1);
      } catch (err) {
        caught = err;
      }
      expect(caught).toBeInstanceOf(AggregateError);
      expect((caught as AggregateError).errors).toHaveLength(2);
      expect((caught as AggregateError).message).toContain('writer');
      expect((caught as AggregateError).message).toContain('sibling');
      expect(b.peek()).toBe(1);

      // The failed effects are not wedged: after the error, set() still runs effects.
      const seen: number[] = [];
      const probe = effect(() => void seen.push(b()));
      disposers.push(probe);
      expect(() => b.set(5)).not.toThrow();
      expect(seen).toEqual([1, 5]);
    } finally {
      for (const dispose of disposers) dispose();
    }
  });
});

describe('effect writing its own computed source', () => {
  it('an effect that writes its own computed source during its run is still notified later', () => {
    const b = signal(0);
    const c = computed(() => b() * 2);
    const seen: number[] = [];
    const dispose = effect(() => {
      seen.push(c());
      if (b.peek() === 0) b.set(1); // write while this effect is mid-run
    });
    try {
      expect(seen).toEqual([0, 2]); // the in-run write re-ran the effect once
      b.set(5);
      expect(seen.at(-1)).toBe(10);
    } finally {
      dispose();
    }
  });

  it('control: the same effect without the in-run write is notified', () => {
    const b = signal(0);
    const c = computed(() => b() * 2);
    const seen: number[] = [];
    const dispose = effect(() => {
      seen.push(c());
    });
    try {
      b.set(5);
      expect(seen).toEqual([0, 10]);
    } finally {
      dispose();
    }
  });

  it('an unconditionally self-writing effect throws at creation, is disposed, and later writes work', () => {
    const b = signal(0);
    const c = computed(() => b() * 2);
    const other = signal(0);
    const seen: number[] = [];
    const disposeOther = effect(() => void seen.push(other()));
    try {
      expect(() =>
        effect(
          () => {
            c();
            b.set(b.peek() + 1);
          },
          { name: 'selfWriter' }
        )
      ).toThrow(ReactiveCycleError);
      expect(() => other.set(1)).not.toThrow();
      expect(seen).toEqual([0, 1]);
    } finally {
      disposeOther();
    }
  });

  it('an effect created inside batch() does not run other pending effects before the batch ends', () => {
    const s = signal(0);
    const b = signal(0);
    const c = computed(() => b() * 2);
    const seenS: number[] = [];
    const disposers = [effect(() => void seenS.push(s()))];
    try {
      batch(() => {
        s.set(1); // queues the effect above
        disposers.push(
          effect(() => {
            c();
            if (b.peek() === 0) b.set(1);
          })
        );
        expect(seenS).toEqual([0]); // still deferred to the end of the batch
      });
      expect(seenS).toEqual([0, 1]);
    } finally {
      for (const dispose of disposers) dispose();
    }
  });

  it('an effect whose try/catch-wrapped computed throws is not re-queued', () => {
    const s = signal(0);
    const c = computed(() => {
      if (s() === 0) throw new Error('boom');
      return s();
    });
    let runs = 0;
    const dispose = effect(() => {
      runs++;
      try {
        c();
      } catch {
        // swallowed: the computed stays DIRTY, which must not re-queue this effect
      }
    });
    try {
      expect(runs).toBe(1); // ran once at creation and was not queued for another run
    } finally {
      dispose();
    }
  });
});

describe('throwing computed does not wedge downstream effects', () => {
  it('an effect observing a computed that threw re-runs once the upstream becomes valid', () => {
    const src = signal(1);
    const c = computed(() => {
      if (src() === 0) throw new Error('bad input');
      return src() * 10;
    });
    const seen: number[] = [];
    const dispose = effect(() => {
      seen.push(c());
    });
    try {
      expect(seen).toEqual([10]);

      // The computed throws while the effect pulls it; the effect's run aborts with that error.
      expect(() => src.set(0)).toThrow('bad input');
      expect(seen).toEqual([10]);

      // The computed stays DIRTY after throwing; this write must still forward CHECK past it and
      // reach the CLEAN effect.
      src.set(2);
      expect(seen).toEqual([10, 20]);

      src.set(3);
      expect(seen).toEqual([10, 20, 30]);
    } finally {
      dispose();
    }
  });

  it('a throwing computed keeps re-evaluating on direct read and recovers on a valid write', () => {
    const src = signal(0);
    let evaluations = 0;
    const c = computed(() => {
      evaluations++;
      if (src() === 0) throw new Error('bad input');
      return src();
    });
    expect(() => c()).toThrow('bad input');
    expect(() => c()).toThrow('bad input'); // not cached as a stale value: re-evaluates
    expect(evaluations).toBe(2);

    src.set(5);
    expect(c()).toBe(5);
    expect(c()).toBe(5);
    expect(evaluations).toBe(3); // memoized again after a successful evaluation
  });
});

describe('computed recovering to its pre-error value', () => {
  // A computed that is 10 for every input except s === 2, where it throws. Recovering to s === 3
  // yields 10 again: Object.is-equal to the cache from before the failure.
  const flaky = (s: () => number): Computed<number> =>
    computed(() => {
      if (s() === 2) throw new Error('bad');
      return 10;
    });

  it('reruns an effect that failed on the computed, with its current independent deps', () => {
    const a = signal(0);
    const s = signal(1);
    const c = flaky(s);
    const seen: Array<[number, number]> = [];
    const dispose = effect(() => void seen.push([a(), c()]));
    try {
      expect(() => s.set(2)).toThrow('bad');
      expect(() => a.set(1)).toThrow('bad'); // the effect's own body runs and fails reading c
      expect(seen).toEqual([[0, 10]]);

      s.set(3); // c recovers to 10 — equal to its pre-error cache
      expect(seen).toEqual([
        [0, 10],
        [1, 10],
      ]);
    } finally {
      dispose();
    }
  });

  it('propagates the recovery through a computed whose own value is unchanged', () => {
    const a = signal(0);
    const s = signal(1);
    const c = flaky(s);
    const viaChain = computed(() => c() + 1);
    const seen: Array<[number, number]> = [];
    const dispose = effect(() => void seen.push([a(), viaChain()]));
    try {
      expect(() => s.set(2)).toThrow('bad');
      expect(() => a.set(1)).toThrow('bad');
      s.set(3);
      expect(seen).toEqual([
        [0, 11],
        [1, 11],
      ]);
    } finally {
      dispose();
    }
  });

  it('every effect whose last run failed on the computed reruns, not only the first to verify it', () => {
    const a = signal(0);
    const s = signal(1);
    const c = flaky(s);
    const seenOne: number[] = [];
    const seenTwo: number[] = [];
    const disposers = [
      effect(() => void seenOne.push(a() * 100 + c())),
      effect(() => void seenTwo.push(a() * 100 + c())),
    ];
    try {
      expect(() => s.set(2)).toThrow(); // both effects fail: aggregated
      expect(() => a.set(1)).toThrow();
      s.set(3);
      expect(seenOne).toEqual([10, 110]);
      expect(seenTwo).toEqual([10, 110]);
    } finally {
      for (const dispose of disposers) dispose();
    }
  });

  it('re-establishes the resource a failed run tore down, once the computed recovers', () => {
    const a = signal(0);
    const s = signal(1);
    const c = flaky(s);
    const events: string[] = [];
    let live = 0;
    const dispose = effect(() => {
      a();
      c();
      live++;
      events.push('acquire');
      return () => {
        live--;
        events.push('release');
      };
    });
    try {
      expect(live).toBe(1);
      expect(() => s.set(2)).toThrow('bad');
      expect(live).toBe(1); // failed while verifying: the previous acquisition is untouched
      expect(() => a.set(1)).toThrow('bad');
      expect(live).toBe(0); // the rerun released the old resource, then failed before re-acquiring

      s.set(3);
      expect(live).toBe(1); // reacquired on recovery
      expect(events).toEqual(['acquire', 'release', 'acquire']);
    } finally {
      dispose();
    }
    expect(live).toBe(0);
    expect(events).toEqual(['acquire', 'release', 'acquire', 'release']);
  });

  it('recovery to a different value still reruns the effect exactly once', () => {
    const a = signal(0);
    const s = signal(1);
    const c = computed(() => {
      if (s() === 2) throw new Error('bad');
      return s() * 10;
    });
    const seen: Array<[number, number]> = [];
    const dispose = effect(() => void seen.push([a(), c()]));
    try {
      expect(() => s.set(2)).toThrow('bad');
      expect(() => a.set(1)).toThrow('bad');
      s.set(3);
      expect(seen).toEqual([
        [0, 10],
        [1, 30],
      ]);
    } finally {
      dispose();
    }
  });

  it('an effect that only failed while verifying keeps its last run on a same-value recovery', () => {
    const s = signal(1);
    const c = flaky(s);
    let live = 0;
    let runs = 0;
    const dispose = effect(() => {
      runs++;
      c();
      live++;
      return () => {
        live--;
      };
    });
    try {
      expect(() => s.set(2)).toThrow('bad'); // failed in verifySources: its last run is intact
      expect(live).toBe(1);
      s.set(3);
      expect(runs).toBe(1); // nothing to redo: the value it observed is the value c settled to
      expect(live).toBe(1);
    } finally {
      dispose();
    }
    expect(live).toBe(0);
  });

  it('equality short-circuiting is intact once the recovery has settled', () => {
    const a = signal(0);
    const s = signal(1);
    const noise = signal(0);
    const c = computed(() => {
      noise();
      if (s() === 2) throw new Error('bad');
      return 10;
    });
    let runs = 0;
    const dispose = effect(() => {
      runs++;
      a();
      c();
    });
    try {
      expect(() => s.set(2)).toThrow('bad');
      expect(() => a.set(1)).toThrow('bad');
      s.set(3); // recovery run
      expect(runs).toBe(3);

      noise.set(1); // c recomputes to the same 10 — healthy again, nothing to rerun
      noise.set(2);
      expect(runs).toBe(3);
    } finally {
      dispose();
    }
  });

  it('a healthy graph that never failed still short-circuits an equal recompute', () => {
    const noise = signal(0);
    const c = computed(() => {
      noise();
      return 10;
    });
    let runs = 0;
    const dispose = effect(() => {
      runs++;
      c();
    });
    try {
      noise.set(1);
      expect(runs).toBe(1);
    } finally {
      dispose();
    }
  });

  it('an effect that swallows the computed failure is not requeued, and still sees the recovery', () => {
    const a = signal(0);
    const s = signal(2);
    const c = flaky(s);
    const seen: Array<number | string> = [];
    const dispose = effect(() => {
      a();
      try {
        seen.push(c());
      } catch {
        seen.push('error');
      }
    });
    try {
      expect(seen).toEqual(['error']);
      a.set(1); // body reruns, swallows the failure again
      expect(seen).toEqual(['error', 'error']); // not requeued by the swallowed throw
      s.set(3);
      expect(seen).toEqual(['error', 'error', 10]);
    } finally {
      dispose();
    }
  });

  it('an effect disposed while its last run was failed is not rerun by the recovery', () => {
    const a = signal(0);
    const s = signal(1);
    const c = flaky(s);
    const seen: number[] = [];
    const dispose = effect(() => void seen.push(a() + c()));
    expect(() => s.set(2)).toThrow('bad');
    expect(() => a.set(1)).toThrow('bad');
    dispose();
    s.set(3);
    expect(seen).toEqual([10]);
  });

  it('a computed disposed while failed is not resurrected by the recovery', () => {
    const s = signal(1);
    let evaluations = 0;
    const c = computed(() => {
      evaluations++;
      if (s() === 2) throw new Error('bad');
      return 10;
    });
    const seen: number[] = [];
    const dispose = effect(() => void seen.push(c()));
    try {
      expect(() => s.set(2)).toThrow('bad');
      c.dispose();
      const before = evaluations;
      s.set(3);
      expect(evaluations).toBe(before);
      expect(seen).toEqual([10]);
    } finally {
      dispose();
    }
  });

  it('a runaway cycle after a recovery still hits the bounded-flush ReactiveCycleError', () => {
    const a = signal(0);
    const s = signal(1);
    const c = flaky(s);
    const ping = signal(0);
    const pong = signal(0);
    const go = signal(false);
    const disposers = [effect(() => void (a() + c()))];
    try {
      expect(() => s.set(2)).toThrow('bad');
      expect(() => a.set(1)).toThrow('bad');
      s.set(3); // recovered
      disposers.push(
        effect(() => {
          if (go()) pong.set(ping() + 1);
        }),
        effect(() => {
          if (go()) ping.set(pong() + 1);
        })
      );
      expect(() => go.set(true)).toThrow(ReactiveCycleError);
    } finally {
      for (const dispose of disposers) dispose();
    }
  });
});

describe('direct-source writes made inside an effect run', () => {
  it('on() normalization: the effect observes the clamped value it wrote', () => {
    const count = signal(0);
    const seen: number[] = [];
    const dispose = effect(
      on(count, (c) => {
        seen.push(c);
        if (c > 10) count.set(10);
      })
    );
    try {
      count.set(15);
      expect(seen).toEqual([0, 15, 10]);
      expect(count()).toBe(10);
    } finally {
      dispose();
    }
  });

  it('a plain effect that reads a signal then writes it under untrack() reruns to reflect the write', () => {
    const count = signal(0);
    const seen: number[] = [];
    const dispose = effect(() => {
      const c = count();
      seen.push(c);
      untrack(() => {
        if (c > 10) count.set(10);
      });
    });
    try {
      count.set(15);
      expect(seen).toEqual([0, 15, 10]);
      expect(count.peek()).toBe(10);
    } finally {
      dispose();
    }
  });

  it('the in-run write is also observed when the effect is first created', () => {
    const count = signal(15);
    const seen: number[] = [];
    const dispose = effect(
      on(count, (c) => {
        seen.push(c);
        if (c > 10) count.set(10);
      })
    );
    try {
      expect(seen).toEqual([15, 10]);
    } finally {
      dispose();
    }
  });

  it('a computed-mediated in-run write still reruns the effect', () => {
    const b = signal(0);
    const c = computed(() => b() * 2);
    const seen: number[] = [];
    const dispose = effect(() => {
      seen.push(c());
      untrack(() => {
        if (b.peek() === 0) b.set(1);
      });
    });
    try {
      expect(seen).toEqual([0, 2]);
    } finally {
      dispose();
    }
  });

  it.each([
    ['without reading the computed again', () => {}],
    ['and peeks the computed', (d: Computed<number>) => void d.peek()],
    ['and reads the computed again', (d: Computed<number>) => void d()],
  ])('an effect that writes the source of a computed it read %s runs again (#969)', (_, look) => {
    const source = signal(0);
    const d = computed(() => source() * 10);
    const seen: number[] = [];
    const dispose = effect(() => {
      seen.push(d());
      if (source.peek() !== 0) return;
      untrack(() => source.set(1));
      look(d);
    });
    expect(seen).toEqual([0, 10]);
    source.set(2);
    expect(seen).toEqual([0, 10, 20]);
    dispose();
  });

  it('a write in a cleanup does not rerun the effect that reads its result next (#969)', () => {
    const source = signal(0);
    const d = computed(() => source() * 10);
    const go = signal(0);
    const seen: number[] = [];
    const dispose = effect(() => {
      go();
      seen.push(d());
      return () => source.set(source.peek() + 1);
    });
    go.set(1);
    expect(seen).toEqual([0, 10]);
    dispose();
  });

  it('an in-run write does not rerun an effect that read only its result (#969)', () => {
    const source = signal(0);
    const before = computed(() => source() >= 0);
    const after = computed(() => source() * 10);
    let runs = 0;
    const dispose = effect(() => {
      runs++;
      before();
      if (source.peek() === 0) untrack(() => source.set(1));
      before.peek(); // recomputed to the value the effect read
      after(); // first read after the write
    });
    expect(runs).toBe(1);
    dispose();
  });

  it('an in-run write that leaves the computed unchanged does not rerun the effect', () => {
    const b = signal(0);
    const size = computed(() => (b() >= 10 ? 'big' : 'small'));
    let runs = 0;
    const dispose = effect(() => {
      runs++;
      size();
      untrack(() => b.set(b.peek() + 1)); // 'small' -> 'small': the computed's value never changes
    });
    try {
      expect(runs).toBe(1); // CHECK severity is preserved: verified, nothing changed, no duplicate run
    } finally {
      dispose();
    }
  });

  it('a same-value untracked write and a write to an unread signal do not rerun the effect', () => {
    const count = signal(0);
    const other = signal(0);
    let runs = 0;
    const dispose = effect(() => {
      runs++;
      count();
      untrack(() => {
        count.set(count.peek()); // Object.is-equal: no notification
        other.set(other.peek() + 1); // not read by this effect
      });
    });
    try {
      expect(runs).toBe(1);
    } finally {
      dispose();
    }
  });

  it('the strongest in-run severity wins when a CHECK and a DIRTY both arrive', () => {
    const direct = signal(0);
    const source = signal(0);
    const derived = computed(() => source() % 2); // flips back and forth: a CHECK that settles unchanged
    const seen: Array<[number, number]> = [];
    const dispose = effect(() => {
      seen.push([direct(), derived()]);
      untrack(() => {
        if (source.peek() === 0) source.set(2); // derived stays 0: CHECK only
        if (direct.peek() === 0) direct.set(7); // direct dependency: DIRTY
      });
    });
    try {
      expect(seen).toEqual([
        [0, 0],
        [7, 0],
      ]);
    } finally {
      dispose();
    }
  });

  it('an unconditional untracked self-write still hits the bounded-flush ReactiveCycleError', () => {
    const count = signal(0);
    const guard = signal(false);
    const probe = signal(0);
    const seenProbe: number[] = [];
    let runs = 0;
    const disposers = [
      effect(
        () => {
          runs++;
          count();
          if (guard()) untrack(() => count.set(count.peek() + 1));
        },
        { name: 'runaway' }
      ),
    ];
    try {
      expect(() => guard.set(true)).toThrow(ReactiveCycleError);
      expect(runs).toBeGreaterThan(1000); // it looped until the flush-wave bound, not once and not forever
      disposers[0]!();
      // Disposing the runaway breaks the cycle; the graph is usable again.
      disposers.push(effect(() => void seenProbe.push(probe())));
      expect(() => probe.set(1)).not.toThrow();
      expect(seenProbe).toEqual([0, 1]);
    } finally {
      for (const dispose of disposers) dispose();
    }
  });

  it('an unconditional untracked self-write throws at creation and the effect is disposed', () => {
    const count = signal(0);
    const other = signal(0);
    const seenOther: number[] = [];
    const disposeOther = effect(() => void seenOther.push(other()));
    try {
      expect(() =>
        effect(
          () => {
            count();
            untrack(() => count.set(count.peek() + 1));
          },
          { name: 'selfWriter' }
        )
      ).toThrow(ReactiveCycleError);
      expect(() => other.set(1)).not.toThrow();
      expect(() => count.set(100)).not.toThrow(); // the creation failure left no zombie behind
      expect(seenOther).toEqual([0, 1]);
    } finally {
      disposeOther();
    }
  });

  it('a mutual-write pair that cycles while the second is created throws there, and the graph recovers', () => {
    const a = signal(0);
    const b = signal(0);
    const other = signal(0);
    const seenOther: number[] = [];
    const disposeOther = effect(() => void seenOther.push(other()));
    const disposeFirst = effect(() => {
      b.set(a() + 1);
    });
    try {
      expect(() =>
        effect(
          () => {
            a.set(b() + 1);
          },
          { name: 'second' }
        )
      ).toThrow(ReactiveCycleError);
      // The failed creation disposed `second`; the first effect no longer has a partner to loop with.
      expect(() => other.set(1)).not.toThrow();
      expect(seenOther).toEqual([0, 1]);
    } finally {
      disposeFirst();
      disposeOther();
    }
  });

  it('siblings keep their order and a self-disposing effect is not requeued', () => {
    const count = signal(0);
    const order: string[] = [];
    let stop: () => void = () => {};
    const disposers = [
      effect(
        on(count, (c) => {
          order.push(`clamp:${c}`);
          if (c > 10) count.set(10);
        })
      ),
      effect(() => void order.push(`mirror:${count()}`)),
    ];
    const stopper = signal(0);
    stop = effect(
      on(stopper, (v) => {
        order.push(`stopper:${v}`);
        if (v === 1) {
          stopper.set(2); // would normally requeue...
          stop(); // ...but the effect disposes itself in the same run
        }
      })
    );
    disposers.push(() => stop());
    try {
      order.length = 0;
      count.set(15);
      expect(order).toEqual(['clamp:15', 'mirror:10', 'clamp:10']);

      order.length = 0;
      stopper.set(1);
      expect(order).toEqual(['stopper:1']); // not rerun for the in-run write, nor by later writes
      stopper.set(3);
      expect(order).toEqual(['stopper:1']);
    } finally {
      for (const dispose of disposers) dispose();
    }
  });
});

describe('effect disposed during its own run', () => {
  it('releases the cleanup the disposing run returned, exactly once', () => {
    const s = signal(0);
    const log: string[] = [];
    const stop = effect(() => {
      const v = s();
      log.push(`run${v}`);
      if (v === 1) stop();
      return () => log.push(`cleanup${v}`);
    });
    s.set(1);
    expect(log).toEqual(['run0', 'cleanup0', 'run1', 'cleanup1']);

    s.set(2); // the disposed effect neither reruns nor repeats a cleanup
    stop(); // nor does a second dispose
    expect(log).toEqual(['run0', 'cleanup0', 'run1', 'cleanup1']);
  });

  it('balances resource acquire and release across a self-disposing run', () => {
    const s = signal(0);
    let acquired = 0;
    let released = 0;
    const stop = effect(() => {
      acquired++;
      if (s() === 1) stop();
      return () => {
        released++;
      };
    });
    s.set(1);
    expect(acquired).toBe(2);
    expect(released).toBe(2);
    s.set(2);
    expect(acquired).toBe(2);
    expect(released).toBe(2);
  });

  it('releases onCleanup() registrations from before and after the disposal point, then the returned cleanup', () => {
    const s = signal(0);
    const log: string[] = [];
    const stop = effect(() => {
      if (s() !== 1) return;
      onCleanup(() => log.push('early'));
      stop();
      log.push('after-stop');
      onCleanup(() => log.push('late'));
      return () => log.push('returned');
    });
    s.set(1);
    // `early` was known to dispose() and ran there; `late` and the return value were registered
    // after it, so they are released once the run has finished — in the usual order.
    expect(log).toEqual(['early', 'after-stop', 'late', 'returned']);
    s.set(2);
    stop();
    expect(log).toEqual(['early', 'after-stop', 'late', 'returned']);
  });

  it('a late cleanup that throws surfaces its error and still releases the returned cleanup once', () => {
    const s = signal(0);
    const log: string[] = [];
    const stop = effect(() => {
      if (s() !== 1) return;
      stop();
      onCleanup(() => {
        throw new Error('late boom');
      });
      return () => log.push('returned');
    });
    expect(() => s.set(1)).toThrow('late boom');
    expect(log).toEqual(['returned']);
    stop();
    s.set(2);
    expect(log).toEqual(['returned']);
  });

  it('a returned cleanup that throws surfaces its error and is not repeated', () => {
    const s = signal(0);
    let calls = 0;
    const stop = effect(() => {
      if (s() !== 1) return;
      stop();
      return () => {
        calls++;
        throw new Error('returned boom');
      };
    });
    expect(() => s.set(1)).toThrow('returned boom');
    expect(calls).toBe(1);
    stop();
    s.set(2);
    expect(calls).toBe(1);
  });

  it('a body that throws after disposing itself still releases what it registered', () => {
    const s = signal(0);
    const log: string[] = [];
    const stop = effect(() => {
      if (s() !== 1) return;
      stop();
      onCleanup(() => log.push('late'));
      throw new Error('body boom');
    });
    expect(() => s.set(1)).toThrow('body boom');
    expect(log).toEqual(['late']);
    s.set(2);
    expect(log).toEqual(['late']);
  });

  it('reads after the disposal point do not relink the effect', () => {
    const trigger = signal(0);
    const later = signal(0);
    let runs = 0;
    const stop = effect(() => {
      runs++;
      if (trigger() !== 1) return;
      stop();
      later(); // would re-subscribe a disposed reaction...
      later.set(5); // ...and then make this write look like a self-write cycle
    });
    expect(() => trigger.set(1)).not.toThrow();
    expect(later.peek()).toBe(5);
    later.set(6);
    trigger.set(2);
    expect(runs).toBe(2); // initial + the disposing run, never reactivated
  });

  it('a computed read after the disposal point does not link or reactivate the effect', () => {
    const trigger = signal(0);
    const dep = signal(0);
    const derived = computed(() => dep() * 2);
    const seen: number[] = [];
    const stop = effect(() => {
      if (trigger() !== 1) return;
      stop();
      seen.push(derived());
    });
    trigger.set(1);
    dep.set(1);
    dep.set(2);
    expect(seen).toEqual([0]);
  });

  it('normal rerun ordering is unchanged: registered cleanups, then the returned one', () => {
    const s = signal(0);
    const log: string[] = [];
    const stop = effect(() => {
      const v = s();
      onCleanup(() => log.push(`registered${v}`));
      return () => log.push(`returned${v}`);
    });
    s.set(1);
    expect(log).toEqual(['registered0', 'returned0']);
    stop();
    expect(log).toEqual(['registered0', 'returned0', 'registered1', 'returned1']);
  });

  it('a sibling disposing another effect releases its cleanup once and never reruns it', () => {
    const s = signal(0);
    const log: string[] = [];
    let stopB: () => void = () => {};
    const stopA = effect(() => {
      if (s() > 0) stopB();
    });
    stopB = effect(() => {
      const v = s();
      log.push(`b${v}`);
      return () => log.push(`cleanup-b${v}`);
    });
    s.set(1);
    expect(log).toEqual(['b0', 'cleanup-b0']);
    s.set(2);
    expect(log).toEqual(['b0', 'cleanup-b0']);
    stopA();
  });

  it('an owner effect disposing a child it created releases the child once', () => {
    const owner = signal(0);
    const log: string[] = [];
    const stopOwner = effect(() => {
      const gen = owner();
      const stopChild = effect(() => {
        log.push(`child${gen}`);
        return () => log.push(`child-cleanup${gen}`);
      });
      return stopChild;
    });
    owner.set(1);
    expect(log).toEqual(['child0', 'child-cleanup0', 'child1']);
    stopOwner();
    expect(log).toEqual(['child0', 'child-cleanup0', 'child1', 'child-cleanup1']);
  });

  it('a self-disposing effect whose release throws does not block its siblings', () => {
    const s = signal(0);
    const siblingSeen: number[] = [];
    const stop = effect(
      () => {
        if (s() !== 1) return;
        stop();
        return () => {
          throw new Error('release boom');
        };
      },
      { name: 'self-disposer' }
    );
    const stopSibling = effect(() => void siblingSeen.push(s()));
    try {
      expect(() => s.set(1)).toThrow('release boom');
      expect(siblingSeen).toEqual([0, 1]);
    } finally {
      stopSibling();
    }
  });
});

describe('triage findings', () => {
  it('a computed can swallow a failing upstream computed when only CHECK-stale', () => {
    const a = signal(0);
    const up = computed(() => {
      if (a() === 1) throw new Error('boom');
      return a();
    });
    const down = computed(() => {
      try {
        return up();
      } catch {
        return -1;
      }
    });
    expect(down()).toBe(0);
    a.set(1);
    expect(down()).toBe(-1);
    a.set(2);
    expect(down()).toBe(2);
  });

  it('an effect cleanup that calls the effect stop() runs exactly once', () => {
    const a = signal(0);
    let stop: () => void = () => {};
    const cleanup = vi.fn(() => stop());
    stop = effect(() => {
      a();
      return cleanup;
    });
    a.set(1);
    expect(cleanup).toHaveBeenCalledTimes(1);
  });

  it('a cleanup that throws is not retried on the next run', () => {
    const a = signal(0);
    const cleanup = vi.fn(() => {
      throw new Error('cleanup boom');
    });
    effect(() => {
      a();
      return cleanup;
    });
    expect(() => a.set(1)).toThrow();
    a.set(2);
    expect(cleanup).toHaveBeenCalledTimes(1);
  });
});

describe('effect whose verification threw is not wedged by a third party refreshing its source', () => {
  // `a` throws while s1 === 1. An effect reading `a` then `c` fails verifying `a` before `c` is ever
  // refreshed; it ends CLEAN but still linked to the stale `c`.
  const graph = () => {
    const s1 = signal(0);
    const s2 = signal(0);
    const a = computed(() => {
      if (s1() === 1) throw new Error('boom');
      return s1();
    });
    const c = computed(() => s2() * 2);
    const seen: Array<[number, number]> = [];
    effect(() => {
      seen.push([a(), c()]);
    });
    return { s1, s2, c, seen };
  };

  it('re-runs after a sibling effect refreshed the unverified source in the same batch', () => {
    const { s1, s2, c, seen } = graph();
    const sibling: number[] = [];
    effect(() => {
      sibling.push(c());
    });

    // `a` throws while the first effect verifies it, so `c` is not refreshed there; the sibling then
    // refreshes `c`. The first effect must not be silently promoted to DIRTY without being queued.
    let thrown: unknown;
    try {
      batch(() => {
        s1.set(1);
        s2.set(5);
      });
    } catch (err) {
      thrown = err;
    }
    const messages = (thrown instanceof AggregateError ? thrown.errors : [thrown]).map(
      (e) => (e as Error).message
    );
    expect(messages.length).toBeGreaterThan(0);
    expect(messages.every((m) => m === 'boom')).toBe(true);

    s1.set(2);
    s2.set(7);
    expect(sibling.at(-1)).toBe(14);
    expect(seen.at(-1)).toEqual([2, 14]);
  });

  it('re-runs after a plain read of the unverified source outside any effect', () => {
    const { s1, s2, c, seen } = graph();
    expect(() => s1.set(1)).toThrow('boom');
    expect(() => s2.set(5)).toThrow('boom');
    expect(c()).toBe(10); // e.g. a click handler reads the computed
    s1.set(2);
    expect(seen.at(-1)).toEqual([2, 10]);
  });

  it('the next write to any source re-runs the effect after a verification-time throw', () => {
    const { s1, s2, c, seen } = graph();
    expect(() => s1.set(1)).toThrow('boom');
    expect(() => s2.set(5)).toThrow('boom'); // `c` is stale but this effect fails verifying `a` first
    expect(c()).toBe(10); // refreshed outside the effect while it is not queued
    expect(() => s2.set(6)).toThrow('boom'); // a write to a source still reaches the effect
    s1.set(2);
    expect(seen.at(-1)).toEqual([2, 12]);
  });
});

describe('self-write cycle error leaves the signal and its derivations in agreement', () => {
  it('a computed of the written signal agrees with the signal after the cycle error', () => {
    const s = signal(1);
    const trigger = signal(0);
    const doubled = computed(() => s() * 2);

    effect(() => {
      if (trigger() === 0) return;
      s(); // subscribe first, then re-link `doubled` after this effect in `s.observers`
      doubled();
      s.set(s.peek() + 10); // programmer error: write a signal this effect reads
    });

    // Make `doubled` stale first so the effect's read re-subscribes it after the effect.
    s.set(2);
    expect(() => trigger.set(1)).toThrow(ReactiveCycleError);

    expect(doubled()).toBe(s.peek() * 2);
  });

  it('keeps the exact message, named and unnamed', () => {
    const s = signal(0);
    effect(() => {
      s();
      expect(() => s.set(1)).toThrow('effect wrote to a signal it reads, during its own run');
    });
    effect(
      () => {
        s();
        expect(() => s.set(2)).toThrow('effect "w" wrote to a signal it reads, during its own run');
      },
      { name: 'w' }
    );
  });

  it('an untracked self-write still re-runs the effect', () => {
    const s = signal(0);
    const seen: number[] = [];
    effect(() => {
      const v = s();
      seen.push(v);
      if (v === 0) untrack(() => s.set(1));
    });
    expect(seen).toEqual([0, 1]);
  });
});

describe('an unobserved computed is released by its sources', () => {
  // `set` snapshots the written signal's observers before colouring them, so the first array built
  // during the write is the observer walk; its length is how many observers that one write visited.
  const observersWalkedBy = (write: () => void): number => {
    const from = vi.spyOn(Array, 'from');
    try {
      write();
      const walk = from.mock.results[0];
      return walk?.type === 'return' ? (walk.value as unknown[]).length : 0;
    } finally {
      from.mockRestore();
    }
  };

  it('recomputes from its current sources when read after its last observer left', () => {
    const store = signal(1);
    let runs = 0;
    const doubled = computed(() => {
      runs++;
      return store() * 2;
    });
    const stop = effect(() => void doubled());
    stop();
    store.set(5);
    expect(doubled()).toBe(10);
    expect(runs).toBe(2);
  });

  it('keeps its cached value while nothing it read has changed', () => {
    const store = signal(1);
    const unrelated = signal(0);
    let runs = 0;
    const base = computed(() => store() + 1);
    const doubled = computed(() => {
      runs++;
      return base() * 2;
    });
    const stop = effect(() => void doubled());
    stop();
    unrelated.set(1);
    expect(doubled()).toBe(4);
    expect(doubled()).toBe(4);
    expect(runs).toBe(1);
  });

  it('an effect that reads a released computed again is notified of later writes', () => {
    const store = signal(1);
    const base = computed(() => store() + 1);
    const doubled = computed(() => base() * 2);
    effect(() => void doubled())(); // observed once, then released
    const seen: number[] = [];
    const stop = effect(() => void seen.push(doubled()));
    store.set(2);
    store.set(3);
    stop();
    expect(seen).toEqual([4, 6, 8]);
  });

  it('stays linked across a re-run of its only observer: no recompute when its sources did not change', () => {
    const store = signal(1);
    const tick = signal(0);
    let runs = 0;
    const doubled = computed(() => {
      runs++;
      return store() * 2;
    });
    const stop = effect(() => {
      tick();
      doubled();
    });
    tick.set(1);
    tick.set(2);
    expect(runs).toBe(1);
    stop();
  });

  it('a write does not walk computeds whose observers were all disposed', () => {
    const store = signal(0);
    for (let i = 0; i < 50; i++) {
      const label = computed(() => `${i}:${store()}`);
      const stop = effect(() => void label());
      stop();
    }
    const live = computed(() => store() + 1);
    const stopLive = effect(() => void live());
    try {
      expect(observersWalkedBy(() => store.set(1))).toBe(1); // `live` only
    } finally {
      stopLive();
    }
  });
});

describe('an effect created inside a running effect is owned by it', () => {
  it('runs one live child per parent, however many times the parent re-ran', () => {
    const route = signal('a');
    const value = signal(0);
    let childRuns = 0;
    const stop = effect(() => {
      route();
      effect(() => {
        value();
        childRuns++;
      });
    });
    route.set('b');
    route.set('c');
    route.set('d');
    childRuns = 0;
    value.set(1);
    expect(childRuns).toBe(1);
    stop();
  });

  it('disposing the parent stops the child and releases its cleanup', () => {
    const value = signal(0);
    const log: string[] = [];
    const stop = effect(() => {
      effect(() => {
        log.push(`child${value()}`);
        return () => log.push('child-cleanup');
      });
    });
    stop();
    value.set(1);
    expect(log).toEqual(['child0', 'child-cleanup']);
  });

  it('disposes the child of a computed when it recomputes', () => {
    const source = signal(0);
    const value = signal(0);
    let childRuns = 0;
    const derived = computed(() => {
      effect(() => {
        value();
        childRuns++;
      });
      return source();
    });
    const stop = effect(() => void derived());
    source.set(1);
    childRuns = 0;
    value.set(1);
    expect(childRuns).toBe(1);
    stop();
    derived.dispose();
  });

  it('an effect created under unowned() outlives the re-run that created it', () => {
    const route = signal('a');
    const value = signal(0);
    const seen: number[] = [];
    let stopChild: (() => void) | undefined;
    const stop = effect(() => {
      route();
      stopChild ??= unowned(() => effect(() => void seen.push(value())));
    });
    route.set('b');
    value.set(1);
    stop();
    value.set(2);
    expect(seen).toEqual([0, 1, 2]);
    stopChild?.();
  });

  it('a child stopped by hand before its parent re-runs is released exactly once', () => {
    const route = signal('a');
    const log: string[] = [];
    let stopChild: (() => void) | undefined;
    const stop = effect(() => {
      const at = route();
      stopChild = effect(() => () => log.push(`cleanup-${at}`));
    });
    stopChild?.();
    route.set('b');
    stop();
    expect(log).toEqual(['cleanup-a', 'cleanup-b']);
  });
});

describe('Computed.peek and ReadonlySignal', () => {
  it('a computed is accepted where a ReadonlySignal is expected', () => {
    const items = signal<string[]>([]);
    const count = computed(() => items().length);
    const renderCount = (value: ReadonlySignal<number>): string => String(value());
    expect(renderCount(count)).toBe('0'); // compile check: Computed<number> → ReadonlySignal<number>
    const untracked: number = count.peek();
    expect(untracked).toBe(0);
  });

  it('peek returns the refreshed value without subscribing the running effect', () => {
    const a = signal(1);
    const doubled = computed(() => a() * 2);
    const seen: number[] = [];
    const stop = effect(() => void seen.push(doubled.peek()));
    a.set(2);
    expect(seen).toEqual([2]); // the effect did not subscribe through peek
    expect(doubled.peek()).toBe(4); // refreshed from the current source
    stop();
  });
});

describe('a signal no reaction reads', () => {
  it('notifies a reaction that first reads it after many writes', () => {
    const s = signal(0);
    for (let i = 1; i <= 5; i++) s.set(i);
    const seen: number[] = [];
    const stop = effect(() => void seen.push(s()));
    s.set(6);
    stop();
    s.set(7);
    expect(seen).toEqual([5, 6]);
  });
});

describe('subscribing and unsubscribing while a write notifies', () => {
  it('an effect disposing a sibling that reads the same signal stops the sibling before it runs', () => {
    const s = signal(0);
    const seen: string[] = [];
    const siblings: Array<() => void> = [];
    const stopFirst = effect(() => {
      const v = s();
      seen.push(`first:${v}`);
      if (v === 1) for (const stop of siblings) stop();
    });
    for (let i = 0; i < 10; i++) siblings.push(effect(() => void seen.push(`sibling${i}:${s()}`)));
    seen.length = 0;
    s.set(1);
    s.set(2);
    stopFirst();
    expect(seen).toEqual(['first:1', 'first:2']);
  });

  it('an effect created during notification runs once with the new value and joins later writes', () => {
    const s = signal(0);
    const seen: string[] = [];
    let child: (() => void) | undefined;
    const stopParent = effect(() => {
      const v = s();
      seen.push(`parent:${v}`);
      if (v === 1 && child === undefined) {
        child = unowned(() => effect(() => void seen.push(`child:${s()}`)));
      }
    });
    s.set(1);
    s.set(2);
    stopParent();
    child?.();
    expect(seen).toEqual(['parent:0', 'parent:1', 'child:1', 'parent:2', 'child:2']);
  });

  it('effects that stop and start reading a computed on the same write see each later write once', () => {
    const s = signal(0);
    const doubled = computed(() => s() * 2);
    const early = computed(() => s() < 2);
    const seen: string[] = [];
    const stops = [
      // Reads `doubled` only while `s` is below 2: the write of 2 unsubscribes it.
      effect(() => {
        if (early()) seen.push(`early:${doubled()}`);
      }),
      // Starts reading `doubled` on that same write.
      effect(() => {
        if (!early()) seen.push(`late:${doubled()}`);
      }),
    ];
    s.set(1);
    s.set(2);
    s.set(3);
    for (const stop of stops) stop();
    expect(seen).toEqual(['early:0', 'early:2', 'late:4', 'late:6']);
  });
});

describe('detached set and peek', () => {
  it('a signal’s set and peek, a computed’s peek and a readonly view’s peek work off the object', () => {
    const s = signal(0);
    const { set, peek } = s;
    const seen: number[] = [];
    const stop = effect(() => void seen.push(s()));
    [1, 2].forEach(set);
    const doubledPeek = computed(() => s() * 2).peek;
    const viewPeek = readonly(s).peek;
    stop();
    expect({ seen, peek: peek(), doubled: doubledPeek(), view: viewPeek() }).toEqual({
      seen: [0, 1, 2],
      peek: 2,
      doubled: 4,
      view: 2,
    });
  });
});

describe('effect whose verification throws after an earlier source changed', () => {
  // The effect reads `w` then `u`, and `w` reads `u` then `t`. Verifying `w` refreshes `u` first, so
  // a change to `u` promotes the effect to DIRTY before `t` throws.
  const graph = () => {
    const a = signal(1);
    const b = signal(1);
    const u = computed(() => a() * 2);
    const t = computed(() => {
      if (b() === 2) throw new Error('boom');
      return 10;
    });
    const w = computed(() => {
      u();
      return t();
    });
    const seen: Array<[number, number]> = [];
    let live = 0;
    const stop = effect(() => {
      seen.push([w(), u()]);
      live++;
      return () => {
        live--;
      };
    });
    return { a, b, u, seen, live: () => live, stop };
  };

  it('re-runs once the failing computed recovers to its pre-error value', () => {
    const { a, b, u, seen, stop } = graph();
    try {
      expect(() =>
        batch(() => {
          a.set(2);
          b.set(2);
        })
      ).toThrow('boom');
      b.set(1);
      expect(u.peek()).toBe(4);
      expect(seen).toEqual([
        [10, 2],
        [10, 4],
      ]); //
    } finally {
      stop();
    }
  });

  it('keeps its last run when nothing it read changed before the throw', () => {
    const { b, seen, live, stop } = graph();
    try {
      expect(() => b.set(2)).toThrow('boom');
      b.set(1);
      expect(seen).toEqual([[10, 2]]); //
      expect(live()).toBe(1); // the run's resource was never released
    } finally {
      stop();
    }
  });

  it('keeps its last run while the failure lasts, then re-runs exactly once', () => {
    const { a, b, seen, live, stop } = graph();
    try {
      expect(() =>
        batch(() => {
          a.set(2);
          b.set(2);
        })
      ).toThrow('boom');
      expect(live()).toBe(1); // failed while verifying: nothing was torn down
      b.set(1);
      a.set(3);
      expect(seen).toEqual([
        [10, 2],
        [10, 4],
        [10, 6],
      ]);
      expect(live()).toBe(1);
    } finally {
      stop();
    }
  });
});

describe('a computed that catches an upstream failure', () => {
  // `b` throws while s === 3, and `catching(b)` falls back to -1. Recovering to s === 2 gives `b` its
  // pre-error value again.
  const graph = () => {
    const s = signal(2);
    const noise = signal(0);
    const b = computed(() => {
      noise();
      const v = s();
      if (v === 3) throw new Error('boom');
      return v;
    });
    let evaluations = 0;
    const catching = (): Computed<number> =>
      computed(() => {
        evaluations++;
        try {
          return b();
        } catch {
          return -1;
        }
      });
    return { s, noise, b, catching, evaluations: () => evaluations };
  };

  it('a pull-only read returns the recovered value', () => {
    const { s, b, catching } = graph();
    const c = catching();
    expect(c()).toBe(2);
    s.set(3);
    expect(c()).toBe(-1);
    s.set(2);
    expect(b.peek()).toBe(2);
    expect(c()).toBe(2); //
  });

  it('an effect observing it sees the recovery', () => {
    const { s, catching } = graph();
    const c = catching();
    const seen: number[] = [];
    const stop = effect(() => void seen.push(c()));
    try {
      s.set(3);
      s.set(2);
      expect(seen).toEqual([2, -1, 2]); //
      expect(c.peek()).toBe(2);
    } finally {
      stop();
    }
  });

  it('released and observed readers of the same failure all recover', () => {
    const { s, catching } = graph();
    const released = catching();
    const observed = catching();
    const releasedMidFailure = catching();
    const seen: number[] = [];
    const stop = effect(() => void seen.push(observed()));
    const stopLater = effect(() => void releasedMidFailure());
    try {
      expect(released()).toBe(2);
      s.set(3);
      expect(released()).toBe(-1);
      stopLater(); // its last observer leaves while it holds the fallback
      s.set(2);
      expect(released()).toBe(2); //
      expect(releasedMidFailure()).toBe(2); //
      expect(seen).toEqual([2, -1, 2]); //
    } finally {
      stop();
    }
  });

  it('an equal recompute short-circuits before any failure and once recovery settled', () => {
    const { s, noise, catching, evaluations } = graph();
    const c = catching();
    let runs = 0;
    const stop = effect(() => {
      runs++;
      c();
    });
    try {
      noise.set(1); // `b` recomputes to an equal 2: neither `c` nor the effect runs
      expect([evaluations(), runs]).toEqual([1, 1]); //
      s.set(3);
      s.set(2);
      expect([evaluations(), runs]).toEqual([3, 3]);
      noise.set(2); // healthy again: back to short-circuiting
      expect([evaluations(), runs]).toEqual([3, 3]); //
    } finally {
      stop();
    }
  });

  it('an effect that catches the failure itself sees the recovery', () => {
    const { s, b } = graph();
    const a = signal(0);
    const seen: Array<number | string> = [];
    const stop = effect(() => {
      a();
      try {
        seen.push(b());
      } catch {
        seen.push('error');
      }
    });
    try {
      expect(() => s.set(3)).toThrow('boom'); // failed while verifying: its last run is kept
      a.set(1); // the body runs and catches the failure
      s.set(2);
      expect(seen).toEqual([2, 'error', 2]);
    } finally {
      stop();
    }
  });

  it('a failing computed behind a catching one stays live across disconnect, peek and reconnect', () => {
    const input = signal(1);
    const parsed = computed(() => {
      if (input() === 0) throw new Error('invalid');
      return input() * 10;
    });
    const safe = computed(() => {
      try {
        return parsed();
      } catch {
        return -1;
      }
    });
    const label = computed(() => `value ${safe()}`);
    const stop1 = effect(() => void label());
    input.set(0);
    stop1();
    label.peek();
    const seen: string[] = [];
    const stop2 = effect(() => void seen.push(label()));
    try {
      expect(() => parsed()).toThrow('invalid');
      input.set(2);
      expect(parsed()).toBe(20);
      expect(label()).toBe('value 20');
      expect(seen).toEqual(['value -1', 'value 20']);
    } finally {
      stop2();
    }
  });

  it('two pulls then an effect: the failing computed still throws and recovers on a valid write', () => {
    const input = signal(0);
    const risky = computed(() => {
      if (input() === 0) throw new Error('invalid');
      return input();
    });
    const safe = computed(() => {
      try {
        return risky();
      } catch {
        return -1;
      }
    });
    const mid = computed(() => safe() * 2);
    const top = computed(() => mid() + 1);
    expect(top()).toBe(-1);
    expect(top()).toBe(-1);
    const seen: number[] = [];
    const stop = effect(() => void seen.push(top()));
    try {
      expect(() => risky()).toThrow('invalid'); // never succeeded: no `undefined` leaks
      input.set(5);
      expect(risky()).toBe(5);
      expect(top()).toBe(11);
      expect(seen).toEqual([-1, 11]);
    } finally {
      stop();
    }
  });

  it('a released failed source that succeeds when reattached ends current and linked', () => {
    const input = signal(0);
    let broken = true; // not a signal: the reattach is the only thing that re-runs `risky`
    let riskyRuns = 0;
    const risky = computed(() => {
      riskyRuns++;
      if (broken) throw new Error('invalid');
      return input();
    });
    const safe = computed(() => {
      try {
        return risky();
      } catch {
        return -1;
      }
    });
    const stop1 = effect(() => void safe());
    stop1();
    safe.peek();
    broken = false;
    const runsBefore = riskyRuns;
    const seen: number[] = [];
    const stop2 = effect(() => void seen.push(safe()));
    try {
      expect(riskyRuns).toBe(runsBefore + 1); // refreshed once by the reattach
      expect(risky()).toBe(0);
      expect(safe()).toBe(0);
      input.set(4);
      expect(risky()).toBe(4);
      expect(seen.at(-1)).toBe(4);
    } finally {
      stop2();
    }
  });

  it('a diamond with one failed branch stays live after reconnect', () => {
    const input = signal(0);
    const bad = computed(() => {
      if (input() === 0) throw new Error('invalid');
      return input();
    });
    const good = computed(() => input() + 100);
    const safe = computed(() => {
      try {
        return bad();
      } catch {
        return -1;
      }
    });
    const joined = computed(() => `${safe()}/${good()}`);
    const stop1 = effect(() => void joined());
    stop1();
    joined.peek();
    const seen: string[] = [];
    const stop2 = effect(() => void seen.push(joined()));
    try {
      expect(() => bad()).toThrow('invalid');
      input.set(3);
      expect(seen).toEqual(['-1/100', '3/103']);
    } finally {
      stop2();
    }
  });

  it('reconnecting a healthy released chain runs no user function', () => {
    const input = signal(1);
    let runs = 0;
    const a = computed(() => (runs++, input() * 2));
    const b = computed(() => (runs++, a() + 1));
    const stop1 = effect(() => void b());
    stop1();
    b.peek();
    const before = runs;
    const stop2 = effect(() => void b());
    try {
      expect(runs).toBe(before);
      input.set(2);
      expect(b()).toBe(5);
      expect(runs).toBe(before + 2);
    } finally {
      stop2();
    }
  });
});

// A seeded differential check of effects over small random graphs whose computeds throw on some
// inputs. A graph is a few signals, then computeds that each sum a few earlier nodes (acyclic by
// construction), then effects that each read a few computeds in order; with `catching`, some
// computeds catch what a source throws and count a fallback instead. Effects never catch here: one
// whose verification throws keeps its last run without running its body, so a body that would have
// caught the error has no from-scratch equivalent. Each step writes random values (alone, or several
// in a batch) or reads a random computed outside any effect, then compares the graph with a
// from-scratch evaluation of the same inputs: a plain read returns or throws what
// the evaluation does, every effect run made during the step saw the evaluation (no glitch, at most
// one run per step), and every effect the evaluation can run ends on it (nothing stale). Fixed seeds
// keep it deterministic; the graph size and step count keep it fast.
describe('seeded differential check of throwing graphs', () => {
  interface ComputedSpec {
    /** Whether `fn` catches what a source throws, counting `CAUGHT` for it instead. */
    readonly catches: boolean;
    readonly sources: readonly number[];
    /** `fn` throws when its sum modulo 4 equals this (4: never). */
    readonly throwsOn: number;
  }
  interface Graph {
    readonly computeds: readonly ComputedSpec[];
    readonly effects: ReadonlyArray<readonly number[]>;
    readonly signals: number;
  }
  const SEEDS = 300;
  const STEPS = 30;
  const CAUGHT = 5;

  // mulberry32: a small deterministic PRNG.
  const prng = (seed: number): ((n: number) => number) => {
    let state = seed >>> 0;
    return (n) => {
      state = (state + 0x6d_2b_79_f5) >>> 0;
      let x = state;
      x = Math.imul(x ^ (x >>> 15), x | 1);
      x ^= x + Math.imul(x ^ (x >>> 7), x | 61);
      return Math.floor((((x ^ (x >>> 14)) >>> 0) / 2 ** 32) * n);
    };
  };
  /** 1 to `max` distinct indices in `[from, below)`, in the order drawn. */
  const picks = (
    int: (n: number) => number,
    max: number,
    from: number,
    below: number
  ): number[] => [...new Set(Array.from({ length: 1 + int(max) }, () => from + int(below - from)))];

  const generate = (int: (n: number) => number, catching: boolean): Graph => {
    const signals = 1 + int(2);
    const computeds: ComputedSpec[] = [];
    for (let k = 0, n = 3 + int(4); k < n; k++) {
      const sources = picks(int, 3, 0, signals + k);
      computeds.push({ catches: catching && int(3) === 0, sources, throwsOn: int(5) });
    }
    const nodes = signals + computeds.length;
    const effects = Array.from({ length: 2 + int(3) }, () => picks(int, 3, signals, nodes));
    return { computeds, effects, signals };
  };

  /** Every node's value for `inputs`; `undefined` where reading the node throws. */
  const evaluate = (graph: Graph, inputs: readonly number[]): Array<number | undefined> => {
    const values: Array<number | undefined> = [...inputs];
    for (const { catches, sources, throwsOn } of graph.computeds) {
      let sum: number | undefined = 0;
      for (const j of sources) {
        const v = values[j] ?? (catches ? CAUGHT : undefined);
        if (v === undefined) {
          sum = undefined;
          break;
        }
        sum += v;
      }
      values.push(sum === undefined || sum % 4 === throwsOn ? undefined : sum % 3);
    }
    return values;
  };

  /** What an effect reading `reads` records for `values`; `undefined` if its body throws. */
  const expectedRun = (
    reads: readonly number[],
    values: ReadonlyArray<number | undefined>
  ): number[] | undefined => {
    const run = reads.map((j) => values[j]);
    return run.every((v) => v !== undefined) ? (run as number[]) : undefined;
  };

  const check = (seed: number, catching: boolean): void => {
    const int = prng(seed);
    const graph = generate(int, catching);
    const inputs = Array.from({ length: graph.signals }, () => int(3));
    const sigs = inputs.map((v) => signal(v));
    const nodes: Array<() => number> = [...sigs];
    for (const { catches, sources, throwsOn } of graph.computeds) {
      nodes.push(
        computed(() => {
          let sum = 0;
          for (const j of sources) {
            const source = nodes[j] as () => number;
            if (!catches) {
              sum += source();
              continue;
            }
            try {
              sum += source();
            } catch {
              sum += CAUGHT;
            }
          }
          if (sum % 4 === throwsOn) throw new Error('boom');
          return sum % 3;
        })
      );
    }
    const runs: number[][][] = graph.effects.map(() => []);
    const stops = graph.effects.map((reads, e) => {
      try {
        return effect(() => {
          const run = reads.map((j) => (nodes[j] as () => number)());
          (runs[e] as number[][]).push(run);
        });
      } catch {
        return undefined; // a first run that throws disposes the effect
      }
    });
    try {
      for (let step = 0; step < STEPS; step++) {
        const before = runs.map((r) => r.length);
        if (int(4) === 0) {
          const j = graph.signals + int(graph.computeds.length);
          let value: number | undefined;
          try {
            value = (nodes[j] as () => number)();
          } catch {
            value = undefined;
          }
          const expected = evaluate(graph, inputs)[j];
          expect({ seed, step, read: j, value }).toEqual({ seed, step, read: j, value: expected });
        } else {
          const writes = Array.from({ length: 1 + int(3) }, () => [int(graph.signals), int(3)]);
          const write = (): void => {
            for (const [i, v] of writes as Array<[number, number]>) {
              inputs[i] = v;
              (sigs[i] as (typeof sigs)[number]).set(v);
            }
          };
          try {
            if (writes.length === 1) write();
            else batch(write);
          } catch {
            // An effect threw; the comparison below is what matters.
          }
        }
        const values = evaluate(graph, inputs);
        graph.effects.forEach((reads, e) => {
          if (stops[e] === undefined) return;
          const expected = expectedRun(reads, values);
          const made = (runs[e] as number[][]).slice(before[e]);
          const last = (runs[e] as number[][]).at(-1);
          expect({ seed, step, effect: e, made }).toEqual({
            seed,
            step,
            effect: e,
            made: made.length === 0 ? [] : [expected],
          });
          if (expected === undefined) return;
          expect({ seed, step, effect: e, last }).toEqual({
            seed,
            step,
            effect: e,
            last: expected,
          });
        });
      }
    } finally {
      for (const stop of stops) stop?.();
    }
  };

  it('effects never run on a glitch and never stay stale', () => {
    for (let seed = 1; seed <= SEEDS; seed++) check(seed, false);
  });

  it('the same holds when computeds catch what a source throws', () => {
    for (let seed = 1; seed <= SEEDS; seed++) check(seed, true);
  });
});

describe('a cleanup that throws does not strand the others of its scope', () => {
  const boom = (): never => {
    throw new Error('cleanup boom');
  };

  it('disposing a parent still stops the child effect registered after the throwing cleanup', () => {
    const source = signal(0);
    const log: string[] = [];
    const stop = effect(() => {
      onCleanup(boom);
      effect(() => void log.push(`child ${source()}`));
      return () => log.push('returned');
    });
    expect(stop).toThrow('cleanup boom');
    source.set(1);
    expect(log).toEqual(['child 0', 'returned']);
  });

  it('a re-run of the parent stops the child of its last run, and stop() the one of the next', () => {
    const trigger = signal(0);
    const source = signal(0);
    let childRuns = 0;
    const stop = effect(() => {
      if (trigger() === 0) onCleanup(boom);
      effect(() => {
        source();
        childRuns++;
      });
    });
    expect(() => trigger.set(1)).toThrow('cleanup boom');
    source.set(1);
    expect(childRuns).toBe(1);
    trigger.set(2); // runs the body the failed cleanup kept from running
    source.set(2);
    expect(childRuns).toBe(3);
    stop();
    source.set(3);
    expect(childRuns).toBe(3);
  });

  it('disposing a computed stops its child effect and unlinks it from its sources', () => {
    const source = signal(0);
    let childRuns = 0;
    const c = computed(() => {
      onCleanup(boom);
      effect(() => {
        source();
        childRuns++;
      });
      return source();
    });
    const stopReader = effect(() => void c());
    expect(() => c.dispose()).toThrow('cleanup boom');
    source.set(1);
    expect(childRuns).toBe(1);
    expect(inspectNode(source)?.dependents).toEqual([]);
    stopReader();
  });

  it('several failures reach the caller as one AggregateError, in the order the cleanups ran', () => {
    const stop = effect(() => {
      onCleanup(() => {
        throw new Error('first');
      });
      onCleanup(() => {
        throw new Error('second');
      });
      return () => {
        throw new Error('returned');
      };
    });
    let caught: unknown;
    try {
      stop();
    } catch (err) {
      caught = err;
    }
    expect(caught).toBeInstanceOf(AggregateError);
    expect((caught as AggregateError).errors.map((e: Error) => e.message)).toEqual([
      'first',
      'second',
      'returned',
    ]);
  });
});

describe('a cleanup run from inside another reaction is not part of that reaction', () => {
  it('an effect that disposes another effect does not subscribe to what the cleanups read', () => {
    const registered = signal(0);
    const returned = signal(0);
    const stopInner = effect(() => {
      onCleanup(() => void registered());
      return () => void returned();
    });
    let runs = 0;
    const stop = effect(() => {
      runs++;
      stopInner();
    });
    registered.set(1);
    returned.set(1);
    expect(runs).toBe(1);
    stop();
  });

  it('an effect that recomputes a computed does not subscribe to what its cleanup reads', () => {
    const source = signal(0);
    const other = signal(0);
    const c = computed(() => {
      onCleanup(() => void other());
      return source();
    });
    c();
    source.set(1);
    let runs = 0;
    const stop = effect(() => {
      runs++;
      c(); // recomputes, so its cleanup runs inside this effect
    });
    other.set(1);
    expect(runs).toBe(1);
    stop();
  });

  it('a write in the first run of an effect does not subscribe it to the cleanups the flush runs', () => {
    const trigger = signal(0);
    const other = signal(0);
    const stopInner = effect(() => {
      trigger();
      return () => void other();
    });
    let runs = 0;
    const stop = effect(() => {
      runs++;
      trigger.set(1);
    });
    other.set(1);
    expect(runs).toBe(1);
    stop();
    stopInner();
  });
});

describe('batch() whose body throws', () => {
  const bodyError = new Error('body');
  const effectError = new Error('effect');

  /** What `batch()` throws when its body writes `s` and then runs `after`. */
  const thrownBy = (s: Signal<number>, after: () => void): unknown => {
    try {
      batch(() => {
        s.set(1);
        after();
      });
    } catch (err) {
      return err;
    }
    return undefined;
  };
  const failBody = (): never => {
    throw bodyError;
  };

  it('reports both errors, the body first, when an effect of its writes also throws', () => {
    const s = signal(0);
    const stop = effect(() => {
      if (s() === 1) throw effectError;
    });
    const caught = thrownBy(s, failBody);
    expect(caught).toBeInstanceOf(AggregateError);
    expect((caught as AggregateError).errors).toEqual([bodyError, effectError]);
    stop();
  });

  it('throws a lone body error unchanged, after the effects of its writes ran', () => {
    const s = signal(0);
    const seen: number[] = [];
    const stop = effect(() => void seen.push(s()));
    expect(thrownBy(s, failBody)).toBe(bodyError);
    expect(seen).toEqual([0, 1]);
    stop();
  });

  it('throws a lone effect error unchanged', () => {
    const s = signal(0);
    const stop = effect(() => {
      if (s() === 1) throw effectError;
    });
    expect(thrownBy(s, () => {})).toBe(effectError);
    stop();
  });

  it('a nested batch passes its body error on and leaves the flush to the outer one', () => {
    const s = signal(0);
    const seen: number[] = [];
    const stop = effect(() => void seen.push(s()));
    batch(() => {
      expect(thrownBy(s, failBody)).toBe(bodyError);
      expect(seen).toEqual([0]);
    });
    expect(seen).toEqual([0, 1]);
    stop();
  });
});

describe('a computed cycle that subscribe() cannot see', () => {
  it('a cycle that forms after the first run throws from the write, and heals', () => {
    const on = signal(false);
    const runs = { a: 0, b: 0 };
    // oxlint-disable-next-line prefer-const -- `b` reads `a`, which is assigned after it
    let a: Computed<number>;
    const b: Computed<number> = computed(() => {
      runs.b++;
      return on() ? a() : 0;
    });
    a = computed(() => {
      runs.a++;
      return b();
    });
    const seen: number[] = [];
    const stop = effect(() => void seen.push(a()));
    runs.a = runs.b = 0;
    expect(() => on.set(true)).toThrow(ReactiveCycleError);
    expect(runs.a).toBeLessThanOrEqual(2);
    expect(runs.b).toBeLessThanOrEqual(2);
    expect(() => a()).toThrow(ReactiveCycleError);
    on.set(false);
    expect(a()).toBe(0);
    stop();
  });

  it('the same cycle throws when no effect observes the computeds', () => {
    const on = signal(false);
    // oxlint-disable-next-line prefer-const -- `b` reads `a`, which is assigned after it
    let a: Computed<number>;
    const b: Computed<number> = computed(() => (on() ? a() : 0));
    a = computed(() => b());
    expect(a()).toBe(0);
    on.set(true);
    expect(() => a()).toThrow(ReactiveCycleError);
    on.set(false);
    expect(a()).toBe(0);
  });

  it('a computed that peeks itself throws', () => {
    const c: Computed<number> = computed((): number => (c.peek() ?? 0) + 1);
    expect(() => c.peek()).toThrow(ReactiveCycleError);
  });

  it('two computeds that read each other through untrack() throw', () => {
    // oxlint-disable-next-line prefer-const -- `b` reads `a`, which is assigned after it
    let a: Computed<number>;
    const b: Computed<number> = computed(() => untrack(() => a()));
    a = computed(() => untrack(() => b()));
    expect(() => a()).toThrow(ReactiveCycleError);
  });
});

describe('a computed that writes a signal it read', () => {
  /** `c` clamps a negative `s` to 0 by writing `s` itself. */
  const clamped = () => {
    const s = signal(-1);
    const c = computed(() => {
      const v = s();
      if (v < 0) untrack(() => s.set(0));
      return v;
    });
    return { s, c };
  };

  it('unobserved: the read that makes the write returns the value for the written signal', () => {
    const { s, c } = clamped();
    expect(c()).toBe(0);
    s.set(5);
    expect(c()).toBe(5);
    s.set(-2);
    expect(c()).toBe(0);
    expect(s()).toBe(0);
  });

  it('observed: an effect sees only the value for the written signal, also on later writes', () => {
    const { s, c } = clamped();
    const seen: number[] = [];
    const stop = effect(() => void seen.push(c()));
    s.set(5);
    s.set(-2);
    expect(c()).toBe(0);
    s.set(6);
    expect(seen).toEqual([0, 5, 0, 6]);
    stop();
  });

  it('the write can come from an effect that the computed wakes', () => {
    const s = signal(-1);
    const request = signal(false);
    const stop = effect(() => {
      if (request()) untrack(() => s.set(0));
    });
    const c = computed(() => {
      const v = s();
      if (v < 0) untrack(() => request.set(true));
      return v;
    });
    expect(c()).toBe(0);
    stop();
  });

  it('a write to a source of a computed it already verified is not lost', () => {
    const s = signal(0);
    const t = signal(0);
    const first = computed(() => s());
    const second = computed(() => {
      if (t() === 1) untrack(() => s.set(1));
      return 0;
    });
    const sum = computed(() => first() + second());
    const seen: number[] = [];
    const stop = effect(() => void seen.push(sum()));
    t.set(1);
    expect(sum()).toBe(1);
    expect(seen).toEqual([0, 1]);
    stop();
  });

  it('an effect that met the failure of such a run sees the value for the written signal', () => {
    const s = signal(-1);
    const c = computed(() => {
      const v = s();
      if (v < 0) {
        untrack(() => s.set(0));
        throw new Error('negative');
      }
      return v;
    });
    const seen: Array<number | string> = [];
    const stop = effect(() => {
      try {
        seen.push(c());
      } catch (err) {
        seen.push((err as Error).message);
      }
    });
    expect(seen).toEqual(['negative', 0]); // caught in the body of the first run
    s.set(5);
    expect(() => s.set(-1)).toThrow('negative'); // met while the effect checked its sources
    expect(seen).toEqual(['negative', 0, 5, 0]);
    stop();
  });

  it('a write that never settles throws ReactiveCycleError naming the computed', () => {
    const s = signal(0);
    const c = computed(
      () => {
        const v = s();
        untrack(() => s.set(v + 1));
        return v;
      },
      { name: 'runaway' }
    );
    expect(() => c()).toThrow(ReactiveCycleError);
    expect(() => c()).toThrow(/computed "runaway"/);
  });
});
