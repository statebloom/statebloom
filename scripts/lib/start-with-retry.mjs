// scripts/lib/start-with-retry.mjs — a screen reader that fails to start gets another go
// (scripts/screen-reader/readers.mjs). VoiceOver sometimes does ("VoiceOver cannot be started").

import { setTimeout as sleep } from 'node:timers/promises';

const ATTEMPTS = 3;
const PAUSE_MS = 10_000;

/**
 * Calls `start` until it works, three times at most. After a failed attempt that is not the last,
 * `stop` cleans up what it left and `delay` waits. Every failure is logged, and the last one thrown.
 *
 * @param {{ start: () => Promise<unknown>, stop: () => Promise<unknown>,
 *   delay?: (ms: number) => Promise<unknown> }} reader
 */
export async function startWithRetry({ start, stop, delay = sleep }) {
  for (let attempt = 1; ; attempt += 1) {
    try {
      await start();
      return;
    } catch (error) {
      console.error(
        `start attempt ${attempt} of ${ATTEMPTS} failed: ${error.message}${error.cause ? ` (${error.cause.message})` : ''}`
      );
      if (attempt === ATTEMPTS) throw error;
      // A reader that did not get far enough to be stopped says so here.
      await stop().catch((stopError) => console.error(`stop: ${stopError.message}`));
      await delay(PAUSE_MS);
    }
  }
}
