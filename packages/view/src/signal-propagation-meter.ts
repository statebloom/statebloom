// Dev-only signal propagation meter: how many computeds recomputed, how many effects ran and how long
// the signal runtime spent propagating, per turn. It is the data behind the signal-propagation rows
// of the `@statebloom/devtools` render HUD, and answers "the fps counter says 60 but the app feels
// slow": a graph with many bindings can spend its time here while every frame still lands.
//
// A turn is the synchronous run between the first signal activity and the next microtask checkpoint,
// so one event handler, one `batch` or one awaited continuation is one turn. Each turn records:
//   * `computeds`: computed evaluations (a computed that recomputes twice counts twice);
//   * `effects`:   effect runs started by a flush;
//   * `flushes`:   outermost effect-queue drains;
//   * `ms`:        wall-clock time inside the signal runtime: a flush, or a computed evaluation that
//     ran outside one. Nested spans (a computed read by an effect, a computed reading a computed)
//     are counted once, in their outermost span, never summed twice. Effect bodies run inside the
//     flush, so a slow effect (a render) is inside `ms`.
//
// Mechanism. `signals.ts` creates one meter in development builds and calls it from `computed()`
// (the compute function is wrapped once, at creation) and from `flush()`. Dev-only and absent from
// production: `signals.ts` reaches this module only inside the bare `process.env.NODE_ENV !==
// 'production'` branch that also installs the registry and the guards, so a production bundle folds
// the call away and `"sideEffects": false` drops the module. Production cost: one `!== undefined`
// check per computed creation and per flush, nothing on a read or a write.
// `signal-propagation-meter.prod-bundle.node.test.ts` asserts the absence against a real bundler.

import type { Dispose } from './signals.js';

/** What one turn spent in the signal runtime. */
export interface PropagationTurn {
  /** Computed evaluations in the turn. */
  readonly computeds: number;
  /** Effect runs started by a flush in the turn. */
  readonly effects: number;
  /** Outermost effect-queue drains in the turn. */
  readonly flushes: number;
  /** Milliseconds inside the signal runtime in the turn (see the module header). */
  readonly ms: number;
}

/** Propagation cost since the meter was created or last reset, closed turns only. */
export interface PropagationStats {
  /** The most recently closed turn, or `undefined` before any. */
  readonly last: PropagationTurn | undefined;
  /** Sum over every closed turn; its `flushes` is the total number of flushes. */
  readonly total: PropagationTurn;
  /** Closed turns that did any signal work. */
  readonly turns: number;
  /** The closed turn that spent the most time. */
  readonly worst: PropagationTurn | undefined;
}

export interface PropagationMeter {
  /** Count one computed evaluation and run `fn`, timing it as part of the outermost span. */
  measureCompute<T>(fn: () => T): T;
  /** Count one flush, run `drain`, timing it. `drain` reports how many effects it ran via
   * `effects`. */
  measureFlush(drain: (effects: (n: number) => void) => void): void;
  /** `String(meter)` reads `[object PropagationMeter]`; also the marker the production-absence
   * checks look for. */
  readonly [Symbol.toStringTag]: 'PropagationMeter';
  /** Forget every recorded turn. The open turn, if any, is dropped too. */
  reset(): void;
  stats(): PropagationStats;
  /** `listener` runs with the new stats each time a turn closes. */
  subscribe(listener: (stats: PropagationStats) => void): Dispose;
}

interface OpenTurn {
  computeds: number;
  effects: number;
  flushes: number;
  ms: number;
}

const EMPTY_TURN: PropagationTurn = { computeds: 0, effects: 0, flushes: 0, ms: 0 };

/** `now` is the monotonic clock in ms; tests inject a fake one. */
export function createPropagationMeter(
  now: () => number = () => performance.now()
): PropagationMeter {
  const listeners = new Set<(stats: PropagationStats) => void>();
  let open: OpenTurn | undefined;
  let epoch = 0;
  let depth = 0;
  let spanStart = 0;
  let last: PropagationTurn | undefined;
  let worst: PropagationTurn | undefined;
  let turns = 0;
  let total: PropagationTurn = EMPTY_TURN;

  const snapshot = (): PropagationStats => ({ last, total, turns, worst });

  const closeTurn = (opened: number): void => {
    // A reset between opening and closing drops the turn it interrupted.
    if (opened !== epoch || open === undefined) return;
    const turn: PropagationTurn = { ...open };
    open = undefined;
    last = turn;
    turns++;
    if (worst === undefined || turn.ms > worst.ms) worst = turn;
    total = {
      computeds: total.computeds + turn.computeds,
      effects: total.effects + turn.effects,
      flushes: total.flushes + turn.flushes,
      ms: total.ms + turn.ms,
    };
    const stats = snapshot();
    for (const listener of Array.from(listeners)) listener(stats);
  };

  const turn = (): OpenTurn => {
    if (open === undefined) {
      open = { computeds: 0, effects: 0, flushes: 0, ms: 0 };
      const opened = epoch;
      queueMicrotask(() => closeTurn(opened));
    }
    return open;
  };

  const enter = (): void => {
    if (depth++ === 0) spanStart = now();
  };

  const exit = (): void => {
    if (--depth === 0) turn().ms += now() - spanStart;
  };

  return {
    [Symbol.toStringTag]: 'PropagationMeter', // not-ui-text: names the object in a debugger

    measureCompute(fn) {
      turn().computeds++;
      enter();
      try {
        return fn();
      } finally {
        exit();
      }
    },

    measureFlush(drain) {
      const current = turn();
      current.flushes++;
      enter();
      try {
        drain((n) => {
          current.effects += n;
        });
      } finally {
        exit();
      }
    },

    reset() {
      epoch++;
      open = undefined;
      last = undefined;
      worst = undefined;
      turns = 0;
      total = EMPTY_TURN;
    },

    stats: snapshot,

    subscribe(listener) {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
  };
}
