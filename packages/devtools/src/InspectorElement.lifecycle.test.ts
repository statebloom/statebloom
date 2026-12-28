/** @vitest-environment jsdom */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { defineElement, tag } from '@statebloom/view';
import type { InspectionSnapshot, StoreHandle } from '@statebloom/local-first';
import { storeSourceFromHandle } from './store-source.js';
import { InspectorElement } from './InspectorElement.js';

defineElement(tag('inspector'), InspectorElement);

const EMPTY: InspectionSnapshot = { intents: [], conflicts: [], subscriptions: [], traces: [] };
const POLL_MS = 500;

function spyStore() {
  const inspect = vi.fn(async () => EMPTY);
  const handle = { inspect } as unknown as StoreHandle;
  return { handle, inspect };
}

function mount(handle: StoreHandle): InspectorElement {
  const el = document.createElement(tag('inspector')) as InspectorElement;
  el.storeSource = storeSourceFromHandle(handle);
  document.body.append(el);
  return el;
}

/** Let the in-flight `inspect()` promise settle so the next interval tick is not skipped. */
async function flush(): Promise<void> {
  for (let i = 0; i < 5; i++) await Promise.resolve();
}

/** Move the element the way `reconnect()` from `@statebloom/testing` does. */
function reconnect(el: InspectorElement): void {
  el.remove();
  document.body.append(el);
}

describe('InspectorElement lifecycle', () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => {
    document.body.querySelectorAll(tag('inspector')).forEach((el) => el.remove());
    vi.useRealTimers();
  });

  it('resumes polling after reconnect while open', async () => {
    const { handle, inspect } = spyStore();
    const el = mount(handle);
    el.open();
    await flush();
    expect(inspect).toHaveBeenCalledTimes(1);

    reconnect(el);
    await flush();
    const afterReconnect = inspect.mock.calls.length;
    vi.advanceTimersByTime(POLL_MS);
    expect(inspect.mock.calls.length).toBeGreaterThan(afterReconnect);
  });

  it('does not poll after reconnect while closed', async () => {
    const { handle, inspect } = spyStore();
    const el = mount(handle);
    reconnect(el);
    await flush();
    vi.advanceTimersByTime(POLL_MS * 4);
    expect(inspect).not.toHaveBeenCalled();
  });

  it('reconnecting twice leaves exactly one poll timer', async () => {
    const { handle, inspect } = spyStore();
    const el = mount(handle);
    el.open();
    reconnect(el);
    reconnect(el);
    await flush();
    inspect.mockClear();
    vi.advanceTimersByTime(POLL_MS);
    expect(inspect).toHaveBeenCalledTimes(1);
  });
});

describe('InspectorElement when its store goes away or changes', () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => {
    document.body.querySelectorAll(tag('inspector')).forEach((el) => el.remove());
    vi.useRealTimers();
  });

  const withIntent: InspectionSnapshot = {
    ...EMPTY,
    intents: [
      {
        id: 'i1',
        entityId: 'todo-1',
        auditLabel: 'todo.rename',
        status: 'pending',
        ts: 1,
        change: {} as never,
      },
    ],
  };

  async function openOnData(): Promise<{
    change: (next: StoreHandle | null) => void;
    el: InspectorElement;
    store: { handle: StoreHandle | null };
  }> {
    const store: { handle: StoreHandle | null } = {
      handle: { inspect: async () => withIntent } as unknown as StoreHandle,
    };
    let notify = (): void => {};
    const el = document.createElement(tag('inspector')) as InspectorElement;
    el.storeSource = {
      getStore: () => store.handle,
      subscribe: (onChange) => {
        notify = onChange;
        return () => {
          notify = () => {};
        };
      },
    };
    document.body.append(el);
    el.open();
    await flush();
    expect(panelText(el)).toContain('todo-1');
    const change = (next: StoreHandle | null): void => {
      store.handle = next;
      notify();
    };
    return { el, change, store };
  }

  const panelText = (el: InspectorElement): string =>
    (el.querySelector('[role="tabpanel"]')?.textContent ?? '').replaceAll(/\s+/g, ' ').trim();

  it('empties the open dialog at once', async () => {
    const { el, change } = await openOnData();
    change(null);
    expect(panelText(el)).toBe('No intents.');
  });

  it('drops the old data before the first poll of the next store', async () => {
    const { el, change } = await openOnData();
    change({ inspect: () => new Promise(() => {}) } as unknown as StoreHandle);
    expect(panelText(el)).toBe('No intents.');
  });

  it('shows nothing of the old store when reopened', async () => {
    const { el, change } = await openOnData();
    el.close();
    change(null);
    el.open();
    expect(panelText(el)).toBe('No intents.');
  });

  it('notices a store that went away while it was detached', async () => {
    const { el, store } = await openOnData();
    el.remove();
    store.handle = null;
    document.body.append(el);
    expect(panelText(el)).toBe('No intents.');
  });
});
