// The queue of a connected toaster stays bounded: a toast equal to one in the queue joins it, and only
// so many toasts wait (#759).
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { userEvent } from 'vitest/browser';
import { defineToaster, type ToasterElement } from './toaster-element.js';
import { toast } from './toast.js';

beforeAll(() => defineToaster());

beforeEach(() => {
  // The timers of toasts only: `userEvent` waits on others.
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'Date'] });
});

afterEach(() => {
  document.body.replaceChildren();
  vi.useRealTimers();
});

function mount(): ToasterElement {
  const el = document.createElement('sb-toaster');
  document.body.append(el);
  return el;
}

const shown = (el: ToasterElement): string[] =>
  [...el.querySelectorAll('[data-toast-id] > span:first-child')].map((span) =>
    span.textContent!.trim()
  );
const dismissFront = (el: ToasterElement): Promise<void> =>
  userEvent.click(el.querySelector('[data-toast-id] button')!);

/** Dismisses toasts until none is left, and returns what was shown first each time. */
function drain(el: ToasterElement): string[] {
  const seen: string[] = [];
  while (shown(el).length > 0) {
    seen.push(shown(el)[0]!);
    el.querySelector<HTMLButtonElement>('[data-toast-id] button')!.click();
  }
  return seen;
}

describe('a toast equal to one in the queue', () => {
  it('raised 1,000 times, is one toast and takes one dismissal', async () => {
    const el = mount();
    for (let i = 0; i < 1000; i += 1) toast.error('Sync failed');
    expect(shown(el)).toEqual(['Sync failed']);
    await dismissFront(el);
    expect(shown(el)).toEqual([]);
    toast.error('Sync failed');
    expect(shown(el)).toEqual(['Sync failed']);
  });

  it('joins one that still waits, which keeps its place', () => {
    const el = mount();
    toast.error('First');
    toast.error('Second');
    toast.error('Third');
    toast.error('Second');
    expect(drain(el)).toEqual(['First', 'Second', 'Third']);
  });

  it.each([0, 1, 500, 999])('is retracted by the id of call %i of 1,000', (call) => {
    const el = mount();
    const ids = Array.from({ length: 1000 }, () => toast.critical('Offline'));
    toast.retract(ids[call]!);
    expect(shown(el)).toEqual([]);
    // The other ids are of a toast that is gone.
    toast.critical('Offline');
    toast.retract(ids[(call + 1) % 1000]!);
    expect(shown(el)).toEqual(['Offline']);
  });

  it('stays apart when it has an action, another type, or another time on screen', () => {
    const el = mount();
    const action = { label: 'Undo', onClick: () => {} };
    toast.error('Sync failed');
    toast.error('Sync failed', { action });
    toast.error('Sync failed', { action });
    toast.critical('Sync failed');
    toast.error('Sync failed', { duration: 1000 });
    toast.success('Sync failed');
    expect(drain(el)).toHaveLength(6);
  });

  it('gives the toast on screen its full time again, unless another one waits', () => {
    const el = mount();
    toast.success('Saved');
    vi.advanceTimersByTime(4000);
    toast.success('Saved');
    vi.advanceTimersByTime(4999);
    expect(shown(el)).toEqual(['Saved']);

    // A loop must not keep the others from the screen.
    toast.error('Upload failed');
    toast.success('Saved');
    vi.advanceTimersByTime(1);
    expect(shown(el)).toEqual(['Upload failed']);
  });
});

describe('the number of toasts that wait', () => {
  it('is 20: the oldest go first, never one on screen or a persistent one', () => {
    const el = mount();
    toast.error('On screen');
    toast.critical('Persistent');
    for (let i = 1; i <= 100; i += 1) toast.error(`Failed ${i}`);
    expect(drain(el)).toEqual([
      'On screen',
      'Persistent',
      ...Array.from({ length: 20 }, (_, i) => `Failed ${81 + i}`),
    ]);
  });
});
