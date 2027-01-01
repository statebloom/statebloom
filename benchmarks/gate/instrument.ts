// Loaded before the benchmark implementation in the count gate's development build: turns on the
// render profiler and hands the page the signal runtime's and the profiler's own counters.
import { getRenderStats, installDefineViewProfiler, resetRenderStats } from '@statebloom/view/dev';
import { getPropagationStats, resetPropagationStats } from '@statebloom/view/signals';

installDefineViewProfiler();

/** How often `keyedRepeat` asked the page for a row, where the gate counts it (`counts.mjs`). */
const page = globalThis as { itemTemplates?: number };

const signalCounts = {
  reset(): void {
    if (page.itemTemplates !== undefined) page.itemTemplates = 0;
    resetPropagationStats();
    resetRenderStats();
  },
  read() {
    const total = getPropagationStats()?.total;
    return {
      computeds: total?.computeds ?? 0,
      effects: total?.effects ?? 0,
      flushes: total?.flushes ?? 0,
      ...(page.itemTemplates === undefined ? {} : { itemTemplates: page.itemTemplates }),
      templates: getRenderStats().reduce((sum, { count }) => sum + count, 0),
    };
  },
};

export type SignalCounts = ReturnType<typeof signalCounts.read>;

Object.assign(globalThis, { signalCounts });
