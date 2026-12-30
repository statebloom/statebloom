// The page of the interaction scenarios: `/?scenario=<id>` shows one of them. The driver (../driver.mjs)
// calls `window.interactions`, makes the input itself, as a user would, and reads the result here.
import { SCENARIOS } from '../config.mjs';
import { filterGrid, openDialogScenario, scrollRows } from './components.js';
import { settle, watchInput, type Reading } from './probe.js';
import { coldStore, writeDuringSync } from './store.js';

export interface Scenario {
  /** Waits for what the input left running, and checks what the page does not show. */
  finish?: () => Promise<void>;
  /** Shows the state before the input. `play` counts from 1. */
  prepare?: (play: number) => Promise<void>;
  /** What the page shows, read from its elements. */
  state: () => string;
}

const factories: Record<keyof typeof SCENARIOS, (main: HTMLElement) => Scenario> = {
  'filter-grid': filterGrid,
  'open-dialog': openDialogScenario,
  'scroll-rows': scrollRows,
  'write-during-sync': writeDuringSync,
  'cold-store': coldStore,
};

const id = new URLSearchParams(location.search).get('scenario');
const factory = Object.entries(factories).find(([known]) => known === id)?.[1];
if (factory === undefined) throw new Error(`There is no scenario "${id}".`);
const scenario = factory(document.querySelector('main')!);
let reading: Promise<Reading | null> | undefined;

const interactions = {
  /** Starts to watch for an input event of `type` and for the frame that shows `expected`. */
  arm(type: string, expected: string, deadlineMs: number): void {
    reading = watchInput(type, () => scenario.state() === expected, deadlineMs);
  },
  finish: () => scenario.finish?.(),
  async prepare(play: number): Promise<void> {
    await scenario.prepare?.(play);
    await settle();
  },
  /** `null` when the end state was not there before the deadline. */
  reading: () => reading,
  state: () => scenario.state(),
};

Object.assign(globalThis, { interactions });
