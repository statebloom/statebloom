/** @vitest-environment jsdom */
import { afterEach, describe, expect, it, vi } from 'vitest';
import { defineElement, tag } from '@statebloom/view';
import { asEntityId } from '@statebloom/core';
import {
  createLocalStore,
  plainSignalFactory,
  type InspectionSnapshot,
  StoreHandle,
} from '@statebloom/store';
import {
  createLocalStoreIntentLogSource,
  createSyncedStoreIntentLogSourceFromHandle,
  type IntentLogSource,
} from './intent-log-source.js';
import { TimeTravelPanelElement } from './time-travel-panel.js';

const TIME_TRAVEL_TAG = tag('time-travel-panel');
// Registered by `installStatebloomDevtools()` at call time; mounted directly here.
defineElement(TIME_TRAVEL_TAG, TimeTravelPanelElement);

interface Todo {
  readonly status: string;
  readonly title: string;
}

const TASK_A = asEntityId('task-a');

const flush = async (): Promise<void> => {
  await Promise.resolve();
  await Promise.resolve();
  await Promise.resolve();
};

/** Mount a panel with `source` assigned directly, before append, and open it. Closed-by-
 *  default behavior has its own dedicated test below. */
function mount(source: IntentLogSource): TimeTravelPanelElement {
  const el = document.createElement(TIME_TRAVEL_TAG) as TimeTravelPanelElement;
  el.source = source;
  document.body.append(el);
  el.open();
  return el;
}

afterEach(() => {
  document.body.querySelectorAll(TIME_TRAVEL_TAG).forEach((el) => el.remove());
});

/**
 * The rendered text of `selector`, whitespace-normalized.
 *
 * Asserting on raw `textContent` makes a test hostage to how oxfmt reflows the lit template that
 * produced the markup; see the same helper in `inspector.a11y.test.ts`. Kept local rather
 * than shared/exported for the same reason: this is test-internal, and a `@statebloom/testing`
 * export would be a StateBloom public-surface change for no gain over a
 * one-line local helper.
 */
function textOf(el: Element, selector: string): string | undefined {
  const node = el.querySelector(selector);
  return node === null ? undefined : (node.textContent ?? '').replaceAll(/\s+/g, ' ').trim();
}

describe('TimeTravelPanelElement — full fidelity (createLocalStore)', () => {
  function threeStepStore() {
    const store = createLocalStore<Todo>({
      signalFactory: plainSignalFactory,
      base: { [TASK_A]: { value: { title: 'A', status: 'todo' }, revision: 1 } },
    });
    store.update(TASK_A, { status: 'in-progress' }); // step 1
    store.update(TASK_A, { status: 'blocked' }); // step 2
    return store;
  }

  it('reconstructs the projection at each step (true projection-at-step)', () => {
    const el = mount(createLocalStoreIntentLogSource(threeStepStore()));
    const projection = (): string =>
      el.querySelector('[data-testid="dev.timeTravel.projection"]')?.textContent ?? '';

    el.setStep(0);
    expect(projection()).toContain('todo'); // base value, nothing applied
    expect(projection()).toContain('synced');

    el.setStep(1);
    expect(projection()).toContain('in-progress');

    el.setStep(2);
    expect(projection()).toContain('blocked');
  });

  it('steps through history and reports the step indicator', () => {
    const el = mount(createLocalStoreIntentLogSource(threeStepStore()));
    const indicator = (): string =>
      el.querySelector('[data-testid="dev.timeTravel.step"]')?.textContent ?? '';

    el.setStep(0);
    expect(indicator()).toContain('Step 0 / 2');
    el.setStep(2);
    expect(indicator()).toContain('Step 2 / 2');
  });

  it('places the slider thumb at the current step through the CSSOM', () => {
    const el = mount(createLocalStoreIntentLogSource(threeStepStore()));
    const thumb = (): HTMLElement => el.querySelector<HTMLElement>('.sb-time-travel-panel__thumb')!;

    el.setStep(1);
    expect(thumb().style.left).toBe('50%');
    el.setStep(2);
    expect(thumb().style.left).toBe('100%');
    expect(thumb().style.length).toBe(1);
  });

  it('shows a per-field diff versus the previous step', () => {
    const el = mount(createLocalStoreIntentLogSource(threeStepStore()));
    el.setStep(1);
    const diff = el.querySelector('[data-testid="dev.timeTravel.diff"]')?.textContent ?? '';
    expect(diff).toContain('status');
    expect(diff).toContain('todo');
    expect(diff).toContain('in-progress');
  });
});

describe('TimeTravelPanelElement — closed by default', () => {
  it('renders nothing until opened, so its fixed overlay cannot intercept app pointer events', () => {
    const store = createLocalStore<Todo>({
      signalFactory: plainSignalFactory,
      base: { [TASK_A]: { value: { title: 'A', status: 'todo' }, revision: 1 } },
    });
    store.update(TASK_A, { status: 'in-progress' });

    // Mount without opening (unlike the `mount()` helper). A dev overlay pinned `position: fixed` on
    // the top-right with the max dev z-index must not be in the DOM while idle: a persistently
    // rendered panel intercepts clicks on the app beneath it. Closed, it renders `nothing`.
    const el = document.createElement(TIME_TRAVEL_TAG) as TimeTravelPanelElement;
    el.source = createLocalStoreIntentLogSource(store);
    document.body.append(el);
    expect(el.querySelector('[data-testid="dev.timeTravel.slider"]')).toBeNull();
    expect(el.querySelector('[data-testid="dev.timeTravel.step"]')).toBeNull();
    expect(el.textContent?.trim() ?? '').toBe('');

    // ⌥⇧T opens it; ⌥⇧T again closes it back to an empty subtree.
    const hotkey = (): void => {
      window.dispatchEvent(
        new KeyboardEvent('keydown', { key: 'T', altKey: true, shiftKey: true })
      );
    };
    hotkey();
    expect(el.querySelector('[data-testid="dev.timeTravel.slider"]')).not.toBeNull();
    hotkey();
    expect(el.querySelector('[data-testid="dev.timeTravel.slider"]')).toBeNull();
    expect(el.textContent?.trim() ?? '').toBe('');
  });
});

describe('TimeTravelPanelElement — redaction boundary (synced store)', () => {
  const SNAP: InspectionSnapshot = {
    intents: [
      {
        id: 'intent-1',
        entityId: 'e1',
        auditLabel: 'task.status.update',
        status: 'rejected',
        createdAt: 1,
        change: {} as never,
      },
    ],
    conflicts: [],
    subscriptions: [],
    traces: [],
  };

  function fakeHandle() {
    const handle = { inspect: vi.fn(async () => SNAP) } as unknown as StoreHandle;
    return { handle };
  }

  it('serves step-nav over the redacted intent list, with the boundary notice and no projection', async () => {
    const { handle } = fakeHandle();
    const el = mount(createSyncedStoreIntentLogSourceFromHandle(handle));
    await flush();
    el.setStep(1);

    // The explicit redaction-boundary notice is present, and projection-at-step is not offered.
    expect(el.querySelector('[data-testid="dev.timeTravel.redactedNotice"]')).not.toBeNull();
    expect(el.querySelector('[data-testid="dev.timeTravel.projection"]')).toBeNull();

    const intents = el.querySelector('[data-testid="dev.timeTravel.intents"]')?.textContent ?? '';
    expect(intents).toContain('task.status.update');
  });
});

describe('TimeTravelPanelElement — per-instance isolation', () => {
  function threeStepStore() {
    const store = createLocalStore<Todo>({
      signalFactory: plainSignalFactory,
      base: { [TASK_A]: { value: { title: 'A', status: 'todo' }, revision: 1 } },
    });
    store.update(TASK_A, { status: 'in-progress' });
    store.update(TASK_A, { status: 'blocked' });
    return store;
  }

  it('gives two panels their own `source`, unaffected by each other (AC1, AC2, AC7)', () => {
    const sourceA = createLocalStoreIntentLogSource(threeStepStore());
    const sourceB = createLocalStoreIntentLogSource(threeStepStore());
    const elA = mount(sourceA);
    const elB = mount(sourceB);

    expect(elA.source).toBe(sourceA);
    expect(elB.source).toBe(sourceB);
    expect(elA.source).not.toBe(elB.source);
  });

  it('surfaces its `label` in the accessible name and visible title, when set (AC6)', () => {
    const el = mount(createLocalStoreIntentLogSource(threeStepStore()));
    el.label = 'Root A';
    el.close();
    el.open();

    const section = el.querySelector('.sb-time-travel-panel');
    expect(section).toHaveAttribute('aria-label', 'Intent-log time-travel — Root A');
    expect(textOf(el, '.sb-time-travel-panel__title')).toBe('Time-travel — Root A');
  });

  it('uses the unlabelled accessible name and title when no `label` is set', () => {
    const el = mount(createLocalStoreIntentLogSource(threeStepStore()));
    const section = el.querySelector('.sb-time-travel-panel');
    expect(section).toHaveAttribute('aria-label', 'Intent-log time-travel');
    expect(textOf(el, '.sb-time-travel-panel__title')).toBe('Time-travel');
  });
});

describe('TimeTravelPanelElement — following the log tail', () => {
  function store() {
    const s = createLocalStore<Todo>({
      signalFactory: plainSignalFactory,
      base: { [TASK_A]: { value: { status: 'todo', title: 't' }, revision: 1 } },
    });
    s.update(TASK_A, { status: 'a' });
    return s;
  }

  it('a panel parked at "now" follows a new intent', () => {
    const s = store();
    const el = mount(createLocalStoreIntentLogSource(s));
    const before = el.step;
    s.update(TASK_A, { status: 'b' });
    expect(el.step).toBe(before + 1);
  });

  it('a panel parked earlier stays put when an intent arrives', () => {
    const s = store();
    const el = mount(createLocalStoreIntentLogSource(s));
    el.setStep(0);
    s.update(TASK_A, { status: 'b' });
    expect(el.step).toBe(0);
  });
});

describe('TimeTravelPanelElement — a closed panel', () => {
  afterEach(() => vi.useRealTimers());

  const mountClosed = (source: IntentLogSource): TimeTravelPanelElement => {
    const el = document.createElement(TIME_TRAVEL_TAG) as TimeTravelPanelElement;
    el.source = source;
    document.body.append(el);
    return el;
  };

  it('reads no log while the store is written to', () => {
    const store = createLocalStore<Todo>({
      signalFactory: plainSignalFactory,
      base: { [TASK_A]: { value: { title: 'A', status: 'todo' }, revision: 1 } },
    });
    const logAt = vi.spyOn(store, 'logAt');
    const el = mountClosed(createLocalStoreIntentLogSource(store));
    store.update(TASK_A, { status: 'in-progress' });
    expect(logAt).not.toHaveBeenCalled();
    el.open();
    el.close();
    logAt.mockClear();
    store.update(TASK_A, { status: 'blocked' });
    expect(logAt).not.toHaveBeenCalled();
  });

  it('does not poll a synced store, before it opens, after it closes or after a move', async () => {
    vi.useFakeTimers();
    const inspect = vi.fn(async (): Promise<InspectionSnapshot> => SNAPSHOT);
    const el = mountClosed(
      createSyncedStoreIntentLogSourceFromHandle({ inspect } as unknown as StoreHandle)
    );
    await vi.advanceTimersByTimeAsync(2000);
    expect(inspect).not.toHaveBeenCalled();

    el.open();
    el.remove();
    document.body.append(el);
    await vi.advanceTimersByTimeAsync(0);
    inspect.mockClear();
    await vi.advanceTimersByTimeAsync(500);
    expect(inspect).toHaveBeenCalledTimes(1);

    el.close();
    inspect.mockClear();
    el.remove();
    document.body.append(el);
    await vi.advanceTimersByTimeAsync(2000);
    expect(inspect).not.toHaveBeenCalled();
  });
});

const SNAPSHOT: InspectionSnapshot = {
  intents: [],
  conflicts: [],
  subscriptions: [],
  traces: [],
};
