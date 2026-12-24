// Loaded before the benchmark implementation in the count gate's development build: turns on the
// render profiler and hands the page the signal runtime's and the profiler's own counters.
import {
  getPropagationStats,
  getRenderStats,
  installDefineViewProfiler,
  resetPropagationStats,
  resetRenderStats,
} from '@statebloom/view';

installDefineViewProfiler();

const signalCounts = {
  reset(): void {
    resetPropagationStats();
    resetRenderStats();
  },
  read() {
    const total = getPropagationStats()?.total;
    return {
      computeds: total?.computeds ?? 0,
      effects: total?.effects ?? 0,
      flushes: total?.flushes ?? 0,
      templates: getRenderStats().reduce((sum, { count }) => sum + count, 0),
    };
  },
};

export type SignalCounts = ReturnType<typeof signalCounts.read>;

Object.assign(globalThis, { signalCounts });
