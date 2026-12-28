// A screen reader that fails to start (#540: "VoiceOver cannot be started") is started again, a few
// times. The reader is a fake; the retry is the one scripts/screen-reader/readers.mjs uses.

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { startWithRetry } from '../lib/start-with-retry.mjs';

let logged: string[];
beforeEach(() => {
  logged = [];
  vi.spyOn(console, 'error').mockImplementation((line: string) => void logged.push(line));
});
afterEach(() => vi.restoreAllMocks());

/** A reader whose start fails `failures` times, and what was done to it. */
function fake(failures: number) {
  const calls: string[] = [];
  let starts = 0;
  return {
    calls,
    run: () =>
      startWithRetry({
        delay: async (ms: number) => void calls.push(`delay ${ms > 0}`),
        start: async () => {
          starts += 1;
          calls.push('start');
          if (starts <= failures) throw new Error(`cannot be started ${starts}`);
        },
        stop: async () => {
          calls.push('stop');
          throw new Error('not running');
        },
      }),
  };
}

describe('starting a screen reader', () => {
  it('starts once when the first start works', async () => {
    const reader = fake(0);
    await reader.run();
    expect(reader.calls).toEqual(['start']);
    expect(logged).toEqual([]);
  });

  it('cleans up, waits and starts again after a failed start', async () => {
    const reader = fake(2);
    await reader.run();
    expect(reader.calls).toEqual([
      'start',
      'stop',
      'delay true',
      'start',
      'stop',
      'delay true',
      'start',
    ]);
    expect(logged.filter((line) => line.includes('cannot be started'))).toHaveLength(2);
  });

  it('gives up after three attempts with the last error', async () => {
    const reader = fake(Infinity);
    await expect(reader.run()).rejects.toThrow('cannot be started 3');
    expect(reader.calls.filter((call) => call === 'start')).toHaveLength(3);
    expect(logged.filter((line) => line.includes('cannot be started'))).toHaveLength(3);
  });
});
