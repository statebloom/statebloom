// A toast stack that grows downward as more toasts arrive would cover ever more of a short viewport
// (three toasts measure 230px). The toaster caps the stack itself: at most one toast is rendered at a
// time; additional toasts wait in FIFO order and appear only as earlier ones are dismissed. See
// `toaster.ts`'s `add`/`dismiss` for the mechanism this file pins.
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { ToasterElement } from './toaster.js';
import { toast } from './toast.js';
import { ANNOUNCE_REPEAT_DELAY_MS, unmountAnnouncer } from '../announcer.js';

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

const toastsOf = (el: ToasterElement): NodeListOf<HTMLElement> =>
  el.querySelectorAll('[data-testid="toast"]');
const statusOf = (el: ToasterElement): HTMLElement | null =>
  el.querySelector('[data-toast-id][data-toast-type="success"]');
const dismissFrontOf = (el: ToasterElement): void =>
  el.querySelector<HTMLButtonElement>('[aria-label="Dismiss"]')!.click();
const assertiveRegion = (): HTMLElement | null =>
  document.querySelector('[data-sb-live-region="assertive"]');

describe('ToasterElement — capped visible stack, FIFO queue', () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });

  afterEach(() => {
    document.body.replaceChildren();
    unmountAnnouncer();
    vi.useRealTimers();
  });

  it('renders only one toast at a time; a second toast waits until the first is dismissed', () => {
    const el = mount();
    toast.success('First');
    toast.success('Second');

    expect(toastsOf(el)).toHaveLength(1);
    expect(statusOf(el)!.textContent).toContain('First');

    dismissFrontOf(el);

    expect(toastsOf(el)).toHaveLength(1);
    expect(statusOf(el)!.textContent).toContain('Second');
  });

  it("a queued toast's auto-dismiss timer does not start until it becomes the visible toast", () => {
    const el = mount();
    toast.success('First', { duration: 1000 });
    toast.success('Second', { duration: 1000 });

    // First's own duration elapses; it auto-dismisses and Second becomes visible in its place.
    vi.advanceTimersByTime(1000);
    expect(toastsOf(el)).toHaveLength(1);
    expect(statusOf(el)!.textContent).toContain('Second');

    // If Second's timer had started the moment it was queued (rather than when it became visible),
    // it would already be gone here.
    vi.advanceTimersByTime(999);
    expect(statusOf(el)).not.toBeNull();
    vi.advanceTimersByTime(1);
    expect(statusOf(el)).toBeNull();
  });

  it("a queued persistent toast's announce() call fires only once it becomes visible, not while queued", () => {
    mount();
    toast.success('Blocking the queue', { duration: 1000 });
    toast.critical('Queued critical');

    vi.advanceTimersByTime(ANNOUNCE_REPEAT_DELAY_MS);
    expect(assertiveRegion()?.textContent ?? '').not.toContain('Queued critical');

    vi.advanceTimersByTime(1000); // the blocking toast auto-dismisses; the critical one takes its place
    vi.advanceTimersByTime(ANNOUNCE_REPEAT_DELAY_MS);
    expect(assertiveRegion()!.textContent).toBe('Queued critical');
  });

  it('toast.retract on a queued (not yet visible) id drops it from the queue without ever rendering it', () => {
    const el = mount();
    toast.success('Visible one', { duration: 1000 });
    const queuedId = toast.critical('Never shown');
    toast.retract(queuedId);

    expect(toastsOf(el)).toHaveLength(1);
    vi.advanceTimersByTime(1000);
    expect(toastsOf(el)).toHaveLength(0);
  });

  // A persistent head never expires, so strict FIFO would starve everything behind it: the first
  // queued transient toast shows alongside it (at most one persistent + one transient).
  it('shows the first queued transient toast alongside a persistent head, then the persistent one alone', () => {
    const el = mount();
    toast.critical('Persistent blocker');
    toast.success('Waits behind it');

    expect(toastsOf(el)).toHaveLength(2);
    expect(el.querySelector('[data-toast-id][data-toast-type="error"]')!.textContent).toContain(
      'Persistent blocker'
    );
    expect(statusOf(el)!.textContent).toContain('Waits behind it');

    dismissFrontOf(el);

    expect(toastsOf(el)).toHaveLength(1);
    expect(statusOf(el)!.textContent).toContain('Waits behind it');
  });
});
