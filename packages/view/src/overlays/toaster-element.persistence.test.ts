// Fake-timer + accessibility coverage for persistent/critical toasts: dismissal, programmatic
// retraction on condition resolution, and the de-duplication of a durable surface + supplemental toast
// pair. How a toast is announced at all is in `toaster-element.announcer.test.ts`.
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { ToasterElement } from './toaster-element.js';
import { subscribeToastRetractions, toast } from './toast.js';
import { announce, ANNOUNCE_REPEAT_DELAY_MS, teardownAnnouncer } from '../announcer.js';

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

const alertOf = (el: ToasterElement): HTMLElement | null =>
  el.querySelector('[data-toast-type="error"]');
const dismissButtonOf = (scope: HTMLElement): HTMLButtonElement =>
  scope.querySelector('[aria-label="Dismiss"]')!;
const assertiveRegion = (): HTMLElement | null =>
  document.querySelector('[data-sb-live-region="assertive"]');

afterEach(() => {
  document.body.replaceChildren();
  teardownAnnouncer();
});

describe('ToasterElement — persistence / severity policy', () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  // Default transient timing for an ordinary toast, alongside the persistent-toast tests below (the
  // baseline is also covered in `toaster-element.a11y.test.ts`).
  it('an ordinary toast.error still auto-dismisses after the default 5s window', () => {
    const el = mount();
    toast.error('Ordinary failure', { duration: 5000 });
    vi.advanceTimersByTime(4999);
    expect(alertOf(el)).not.toBeNull();
    vi.advanceTimersByTime(1);
    expect(alertOf(el)).toBeNull();
  });

  // A persistent/critical error does not auto-dismiss after the ordinary default timeout, no matter
  // how long fake time advances.
  it('toast.critical() never auto-dismisses, even far past the default 5s window', () => {
    const el = mount();
    toast.critical('The local data engine stopped responding.');
    expect(alertOf(el)).not.toBeNull();

    vi.advanceTimersByTime(5000);
    expect(alertOf(el)).not.toBeNull();

    vi.advanceTimersByTime(60_000);
    expect(alertOf(el)).not.toBeNull();
  });

  it('toast.error({ persistent: true }) behaves the same as toast.critical() for auto-dismiss', () => {
    const el = mount();
    toast.error('Durable failure', { persistent: true });
    vi.advanceTimersByTime(120_000);
    expect(alertOf(el)).not.toBeNull();
  });

  // Accessible dismissal: the dismiss button is present and works on a persistent toast as it does on
  // a transient one.
  it('a persistent toast is removed by its dismiss button', () => {
    const el = mount();
    toast.critical('Dismiss me too');
    const toastEl = alertOf(el)!;
    dismissButtonOf(toastEl).click();
    expect(alertOf(el)).toBeNull();
  });

  // "… or the underlying condition resolves": the programmatic retraction path.
  it('toast.retract(id) removes a persistent toast when its condition resolves, with no user click', () => {
    const el = mount();
    const id = toast.critical('Sync failed, retrying…');
    expect(alertOf(el)).not.toBeNull();

    toast.retract(id);
    expect(alertOf(el)).toBeNull();
  });

  it('toast.retract(id) is a no-op for an id that is not currently shown', () => {
    const el = mount();
    toast.critical('Still here');
    toast.retract(999_999);
    expect(alertOf(el)).not.toBeNull();
  });

  it('subscribeToastRetractions observes a retraction fired through toast.retract', () => {
    mount();
    const listener = vi.fn();
    const unsubscribe = subscribeToastRetractions(listener);
    const id = toast.critical('Observed');
    toast.retract(id);
    expect(listener).toHaveBeenCalledWith(id);
    unsubscribe();
  });

  // Pause-on-hover must keep working, and a persistent toast, which never has a pending timer, must
  // not gain a spurious one on pointer-leave.
  it('hovering/leaving a persistent toast never starts an auto-dismiss timer', () => {
    const el = mount();
    toast.critical('Hover me, I never auto-dismiss');
    const toastEl = alertOf(el)!;

    toastEl.dispatchEvent(new PointerEvent('pointerenter', { bubbles: true }));
    toastEl.dispatchEvent(new PointerEvent('pointerleave', { bubbles: true }));

    vi.advanceTimersByTime(120_000);
    expect(alertOf(el)).not.toBeNull();
  });

  // Only the front toast renders, and lit-html reuses the same DOM node across a front-toast swap
  // (both calls hit the same `toastTemplate` template position), so a captured element reference
  // stays `.isConnected` across the swap and can't tell the two apart. Re-query `alertOf(el)` fresh at
  // each step and assert on content/attributes instead.
  it('pause-on-hover still works for an ordinary (non-persistent) toast queued ahead of a persistent one', () => {
    const el = mount();
    toast.error('I am ordinary', { duration: 5000 });
    toast.critical('I stay forever');
    expect(alertOf(el)!.textContent).toContain('I am ordinary');

    vi.advanceTimersByTime(2500);
    alertOf(el)!.dispatchEvent(new PointerEvent('pointerenter', { bubbles: true }));
    vi.advanceTimersByTime(10_000);
    expect(alertOf(el)!.textContent).toContain('I am ordinary');

    alertOf(el)!.dispatchEvent(new PointerEvent('pointerleave', { bubbles: true }));
    vi.advanceTimersByTime(4999);
    expect(alertOf(el)!.textContent).toContain('I am ordinary');
    vi.advanceTimersByTime(1);

    // The ordinary toast just auto-dismissed; the queued persistent one is now the front.
    expect(alertOf(el)!.textContent).toContain('I stay forever');
    expect(alertOf(el)!.getAttribute('data-toast-persistent')).toBe('');
    vi.advanceTimersByTime(120_000);
    expect(alertOf(el)!.textContent).toContain('I stay forever');
  });

  it('a durable surface announcing the same failure text collapses with the toast announcement (AC5 dedupe)', () => {
    mount();
    // Simulate a durable inline/page error surface calling `announce()` directly for the same failure
    // a persistent toast is about to supplement.
    announce('Same underlying failure', { politeness: 'assertive' });
    const timerCountAfterDurableAnnounce = vi.getTimerCount();

    toast.critical('Same underlying failure');
    const timerCountAfterToast = vi.getTimerCount();

    // The toast's announce() call for identical text on the same channel, within
    // ANNOUNCE_DEDUPE_WINDOW_MS of the durable surface's call, is suppressed before it reaches the
    // clear-then-set mechanism, so it schedules no additional repeat-write timer.
    expect(timerCountAfterToast).toBe(timerCountAfterDurableAnnounce);

    vi.advanceTimersByTime(ANNOUNCE_REPEAT_DELAY_MS);
    expect(assertiveRegion()!.textContent).toBe('Same underlying failure');
  });

  it('a genuine repeat after the de-dupe window elapses still re-announces (not permanently suppressed)', () => {
    mount();
    announce('Retried and failed again', { politeness: 'assertive' });
    vi.advanceTimersByTime(600); // past ANNOUNCE_DEDUPE_WINDOW_MS (500ms)

    const timerCountBeforeToast = vi.getTimerCount();
    toast.critical('Retried and failed again');
    const timerCountAfterToast = vi.getTimerCount();

    // Outside the window: this is treated as a new, distinct announcement, so it schedules its own
    // repeat-write timer.
    expect(timerCountAfterToast).toBeGreaterThan(timerCountBeforeToast);
  });
});
