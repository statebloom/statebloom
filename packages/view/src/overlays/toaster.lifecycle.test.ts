// A toaster that is moved in the DOM (disconnect + connect) must re-arm its visible toast's timer.
// A persistent head must not starve a later transient toast of visibility/announcement.
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { ToasterElement } from './toaster.js';
import { toast } from './toast.js';
import { announce, unmountAnnouncer } from '../announcer.js';

beforeAll(() => {
  if (!customElements.get('sb-toaster')) {
    customElements.define('sb-toaster', ToasterElement);
  }
});

beforeEach(() => {
  vi.useFakeTimers();
});

afterEach(() => {
  document.body.replaceChildren();
  unmountAnnouncer();
  vi.useRealTimers();
});

function mount(): ToasterElement {
  const el = document.createElement('sb-toaster') as ToasterElement;
  document.body.append(el);
  return el;
}

const texts = (el: HTMLElement): string[] =>
  [...el.querySelectorAll('[data-testid="toast"] > span:first-child')].map((n) =>
    n.textContent!.trim()
  );
const liveText = (politeness: 'assertive' | 'polite'): string =>
  document.querySelector(`[data-sb-live-region="${politeness}"]`)?.textContent ?? '';

describe('ToasterElement — move in the DOM', () => {
  it('a transient front toast still auto-dismisses and the queue drains after a move', () => {
    const el = mount();
    toast.success('A');
    toast.success('B');
    expect(texts(el)).toEqual(['A']);
    const holder = document.createElement('div');
    document.body.append(holder);
    holder.append(el);
    expect(texts(el)).toEqual(['A']);
    vi.advanceTimersByTime(5000);
    expect(texts(el)).toEqual(['B']);
    vi.advanceTimersByTime(5000);
    expect(texts(el)).toEqual([]);
  });

  it('a transient toast is not re-announced by a move', () => {
    const el = mount();
    toast.success('Saved', { duration: 60_000 });
    vi.advanceTimersByTime(1000);
    expect(liveText('polite')).toBe('Saved');
    announce('Something else');
    vi.advanceTimersByTime(1000);
    const holder = document.createElement('div');
    document.body.append(holder);
    holder.append(el);
    vi.advanceTimersByTime(1000);
    expect(texts(el)).toEqual(['Saved']);
    expect(liveText('polite')).toBe('Something else');
  });

  it('a persistent front toast is not re-announced by a move and gets no timer', () => {
    const el = mount();
    toast.critical('Sync failed');
    vi.advanceTimersByTime(1000); // let the first announcement flush
    const holder = document.createElement('div');
    document.body.append(holder);
    holder.append(el);
    vi.advanceTimersByTime(60_000);
    expect(texts(el)).toEqual(['Sync failed']);
    expect(liveText('assertive').match(/Sync failed/g) ?? []).toHaveLength(1);
  });
});

describe('ToasterElement — persistent head does not starve later toasts', () => {
  it('a later toast.error shows alongside a persistent toast and then auto-dismisses', () => {
    const el = mount();
    toast.critical('Sync failed');
    toast.error('Delete failed', { duration: 5000 });
    expect(texts(el)).toEqual(['Sync failed', 'Delete failed']);
    vi.advanceTimersByTime(5000);
    expect(texts(el)).toEqual(['Sync failed']);
  });

  it('keeps at most one persistent + one transient visible; later transients wait', () => {
    const el = mount();
    toast.critical('Sync failed');
    toast.error('First', { duration: 5000 });
    toast.success('Second');
    toast.critical('Another durable');
    expect(texts(el)).toEqual(['Sync failed', 'First']);
    vi.advanceTimersByTime(5000);
    expect(texts(el)).toEqual(['Sync failed', 'Second']);
  });

  it('a persistent toast queued behind a transient one still waits its turn', () => {
    const el = mount();
    toast.success('Quick');
    toast.critical('Durable');
    expect(texts(el)).toEqual(['Quick']);
    vi.advanceTimersByTime(5000);
    expect(texts(el)).toEqual(['Durable']);
  });
});

it('leaves no node behind for the toasts it has shown', async () => {
  const el = mount();
  const stack = () => el.querySelector('[role="region"]')!.childNodes.length;
  toast.success('first');
  vi.advanceTimersByTime(5000);
  // A toast that has faded out takes its element with it.
  const fadedOut = async (): Promise<void> => {
    const fades = el.querySelector('[role="region"]')!.getAnimations({ subtree: true });
    await Promise.all(fades.map(({ finished }) => finished));
  };
  await fadedOut();
  const empty = stack();
  for (const message of ['second', 'third', 'fourth']) {
    toast.success(message);
    vi.advanceTimersByTime(5000);
  }
  expect(texts(el)).toEqual([]);
  await fadedOut();
  expect(stack()).toBe(empty);
});
