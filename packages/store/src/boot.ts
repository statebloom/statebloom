// Boot-phase timing. A store core marks each phase as its boot reaches it, in this order:
//
//   engine-ready   the database engine is instantiated and open.
//   schema-loaded  the boot schema is applied.
//   first-query    the first query against the opened store has returned.
//
// Each mark is the time since the timer was created; `finish()` adds the total. The core sends the
// result as the `ready` event's `timing`. The
// package sets no budget: a host compares these timings with a budget of its own.
export type BootPhase = 'engine-ready' | 'schema-loaded' | 'first-query';

export interface BootTiming {
  phases: Record<string, number>;
  totalMs: number;
}

export interface BootTimer {
  finish(): BootTiming;
  mark(phase: BootPhase): void;
}

export function createBootTimer(clock: () => number = () => performance.now()): BootTimer {
  const start = clock();
  const phases: Record<string, number> = {};
  return {
    mark(phase) {
      phases[phase] = clock() - start;
    },
    finish() {
      return { phases, totalMs: clock() - start };
    },
  };
}
