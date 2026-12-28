// Timer holds on a toast that need no layout: a hidden document stops the timers and they go on with
// the time they had left, and a touch or pen press holds a toast until a grace period after the lift.
// (Hover and keyboard-focus holds are in `toaster-element.a11y.test.ts`.) Also the toaster's own
// `duration` attribute.
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { ToasterElement } from './toaster-element.js';
import { toast } from './toast.js';

beforeAll(() => {
  if (!customElements.get('sb-toaster')) {
    customElements.define('sb-toaster', ToasterElement);
  }
});

function mount(): ToasterElement {
  const el = document.createElement('sb-toaster') as ToasterElement;
  document.body.append(el);
  return el;
}

const statusOf = (el: ToasterElement): HTMLElement | null =>
  el.querySelector('[data-toast-type="success"]');

let visibility: DocumentVisibilityState = 'visible';

function setVisibility(state: DocumentVisibilityState): void {
  visibility = state;
  document.dispatchEvent(new Event('visibilitychange'));
}

function pointer(el: HTMLElement, type: string, pointerType: string): void {
  const event = new Event(type, { bubbles: true });
  Object.defineProperty(event, 'pointerType', { value: pointerType });
  el.dispatchEvent(event);
}

beforeEach(() => {
  vi.useFakeTimers();
  visibility = 'visible';
  Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => visibility });
});

afterEach(() => {
  delete (document as { visibilityState?: unknown }).visibilityState;
  document.body.replaceChildren();
  vi.useRealTimers();
});

describe('ToasterElement — hidden document', () => {
  it('stops a running timer while hidden and resumes with the time it had left', () => {
    const el = mount();
    toast.success('Saved');
    vi.advanceTimersByTime(3000);

    setVisibility('hidden');
    vi.advanceTimersByTime(60_000);
    expect(statusOf(el)).not.toBeNull();

    setVisibility('visible');
    vi.advanceTimersByTime(1999);
    expect(statusOf(el)).not.toBeNull();
    vi.advanceTimersByTime(1);
    expect(statusOf(el)).toBeNull();
  });

  it('starts a toast shown while hidden with its full duration once visible', () => {
    const el = mount();
    setVisibility('hidden');
    toast.success('Saved');
    vi.advanceTimersByTime(60_000);
    expect(statusOf(el)).not.toBeNull();

    setVisibility('visible');
    vi.advanceTimersByTime(4999);
    expect(statusOf(el)).not.toBeNull();
    vi.advanceTimersByTime(1);
    expect(statusOf(el)).toBeNull();
  });

  it('keeps a hover hold across a hide and show', () => {
    const el = mount();
    toast.success('Saved');
    statusOf(el)!.dispatchEvent(new PointerEvent('pointerenter', { bubbles: true }));
    setVisibility('hidden');
    setVisibility('visible');
    vi.advanceTimersByTime(60_000);
    expect(statusOf(el)).not.toBeNull();
  });
});

describe('ToasterElement: moved by the app', () => {
  it.each([
    [
      'hover',
      (el: ToasterElement) => statusOf(el)!.dispatchEvent(new PointerEvent('pointerenter')),
    ],
    ['focus', (el: ToasterElement) => statusOf(el)!.querySelector('button')!.focus()],
  ])('a %s that the move ended does not hold the toast', (_name, hold) => {
    const el = mount();
    toast.success('Saved');
    hold(el);
    const next = document.createElement('div');
    document.body.append(next);
    el.remove();
    next.append(el);
    // Starts the timer again, unless something holds the toast.
    el.setAttribute('duration', '1000');
    vi.advanceTimersByTime(1000);
    expect(statusOf(el)).toBeNull();
  });
});

describe('ToasterElement — touch and pen', () => {
  it('holds a toast while a finger is on it and for a grace period after the lift', () => {
    const el = mount();
    toast.success('Saved');
    vi.advanceTimersByTime(4000);

    pointer(statusOf(el)!, 'pointerdown', 'touch');
    vi.advanceTimersByTime(60_000);
    expect(statusOf(el)).not.toBeNull();

    pointer(statusOf(el)!, 'pointerup', 'touch');
    vi.advanceTimersByTime(2999);
    expect(statusOf(el)).not.toBeNull();
    // The grace period ends and the full duration starts again.
    vi.advanceTimersByTime(1 + 4999);
    expect(statusOf(el)).not.toBeNull();
    vi.advanceTimersByTime(1);
    expect(statusOf(el)).toBeNull();
  });

  it('holds a toast for a pen and for a cancelled touch', () => {
    const el = mount();
    toast.success('Saved');
    pointer(statusOf(el)!, 'pointerdown', 'pen');
    vi.advanceTimersByTime(60_000);
    expect(statusOf(el)).not.toBeNull();
    pointer(statusOf(el)!, 'pointercancel', 'pen');
    vi.advanceTimersByTime(3000 + 5000);
    expect(statusOf(el)).toBeNull();
  });

  it('a second touch during the grace period holds it again', () => {
    const el = mount();
    toast.success('Saved');
    pointer(statusOf(el)!, 'pointerdown', 'touch');
    pointer(statusOf(el)!, 'pointerup', 'touch');
    vi.advanceTimersByTime(2000);
    pointer(statusOf(el)!, 'pointerdown', 'touch');
    vi.advanceTimersByTime(60_000);
    expect(statusOf(el)).not.toBeNull();
  });

  it('a mouse press does not hold the toast', () => {
    const el = mount();
    toast.success('Saved');
    pointer(statusOf(el)!, 'pointerdown', 'mouse');
    pointer(statusOf(el)!, 'pointerup', 'mouse');
    vi.advanceTimersByTime(5000);
    expect(statusOf(el)).toBeNull();
  });
});

describe('ToasterElement — duration attribute', () => {
  function mountWith(duration: string): ToasterElement {
    const el = document.createElement('sb-toaster') as ToasterElement;
    el.setAttribute('duration', duration);
    document.body.append(el);
    return el;
  }

  const texts = (el: ToasterElement): string[] =>
    [...el.querySelectorAll('[data-testid="toast"] > span:first-child')].map(
      (node) => node.textContent?.trim() ?? ''
    );

  it('sets how long a success toast stays, and the duration of a toast wins over it', () => {
    const el = mountWith('12000');
    toast.success('Saved');
    vi.advanceTimersByTime(11_999);
    expect(texts(el)).toEqual(['Saved']);
    vi.advanceTimersByTime(1);
    expect(texts(el)).toEqual([]);

    toast.success('Quick', { duration: 1000 });
    vi.advanceTimersByTime(1000);
    expect(texts(el)).toEqual([]);
  });

  it('gives no timer to a toast that stays until dismissed', () => {
    const el = mountWith('1000');
    toast.error('Failed');
    vi.advanceTimersByTime(60_000);
    expect(texts(el)).toEqual(['Failed']);
  });

  it('`off` keeps a success toast, also after a hover, and the duration of a toast still wins', () => {
    const el = mountWith('off');
    toast.success('Quick', { duration: 1000 });
    vi.advanceTimersByTime(1000);
    expect(texts(el)).toEqual([]);

    toast.success('Saved');
    statusOf(el)!.dispatchEvent(new PointerEvent('pointerenter'));
    statusOf(el)!.dispatchEvent(new PointerEvent('pointerleave'));
    vi.advanceTimersByTime(600_000);
    expect(texts(el)).toEqual(['Saved']);
  });

  it('`off` lets neither a success nor an error hold up the other', () => {
    const el = mountWith('off');
    toast.success('Saved');
    toast.success('Saved again');
    toast.error('Failed');
    toast.error('Failed again');
    expect(texts(el)).toEqual(['Saved', 'Failed']);
    el.querySelector<HTMLButtonElement>('[aria-label="Dismiss"]')!.click();
    expect(texts(el)).toEqual(['Saved again', 'Failed']);
  });

  it('a change applies to the toast on screen', () => {
    const el = mountWith('off');
    toast.success('Saved');
    vi.advanceTimersByTime(60_000);
    el.setAttribute('duration', '2000');
    vi.advanceTimersByTime(1999);
    expect(texts(el)).toEqual(['Saved']);
    vi.advanceTimersByTime(1);
    expect(texts(el)).toEqual([]);

    toast.success('Kept');
    vi.advanceTimersByTime(1000);
    el.setAttribute('duration', 'off');
    vi.advanceTimersByTime(60_000);
    expect(texts(el)).toEqual(['Kept']);
  });

  it.each(['', '0', '-1', 'soon', 'Infinity'])('falls back to 5 seconds for %j', (duration) => {
    const el = mountWith(duration);
    toast.success('Saved');
    vi.advanceTimersByTime(4999);
    expect(texts(el)).toEqual(['Saved']);
    vi.advanceTimersByTime(1);
    expect(texts(el)).toEqual([]);
  });
});
