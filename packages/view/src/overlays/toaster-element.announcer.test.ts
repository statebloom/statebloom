// How a toast is announced. A live region inserted together with its text is often silent, and Chromium
// raises an alert event for an inserted `role="alert"` whatever its `aria-live` says. So no toast is a
// live region: each is spoken once through the shared `announce()` regions, which are in the page
// before any toast. A page cannot read what a screen reader says; the regions' text is the proxy.
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { ToasterElement } from './toaster-element.js';
import { toast } from './toast.js';
import { ANNOUNCE_REPEAT_DELAY_MS, unmountAnnouncer } from '../announcer.js';

beforeAll(() => {
  if (!customElements.get('sb-toaster')) {
    customElements.define('sb-toaster', ToasterElement);
  }
});

beforeEach(() => {
  vi.useFakeTimers();
  unmountAnnouncer();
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

const spoken = (): { assertive: string | undefined; polite: string | undefined } => ({
  assertive: document.querySelector('[data-sb-live-region="assertive"]')?.textContent,
  polite: document.querySelector('[data-sb-live-region="polite"]')?.textContent,
});

describe('ToasterElement — announcements', () => {
  it('mounts the empty live regions when it connects, before any toast', () => {
    mount();
    expect(spoken()).toEqual({ assertive: '', polite: '' });
  });

  it('speaks a success politely and an error assertively', () => {
    mount();
    toast.success('Saved');
    vi.advanceTimersByTime(ANNOUNCE_REPEAT_DELAY_MS);
    expect(spoken()).toEqual({ assertive: '', polite: 'Saved' });
    vi.advanceTimersByTime(5000);

    toast.error('Could not save');
    vi.advanceTimersByTime(ANNOUNCE_REPEAT_DELAY_MS);
    expect(spoken()).toEqual({ assertive: 'Could not save', polite: 'Saved' });
  });

  it('speaks a persistent toast assertively', () => {
    mount();
    toast.critical('Sync stopped');
    vi.advanceTimersByTime(ANNOUNCE_REPEAT_DELAY_MS);
    expect(spoken().assertive).toBe('Sync stopped');
  });

  it("speaks an action's label after the message, so the user learns there is an action", () => {
    mount();
    toast.success('Message archived.', { action: { label: 'Undo', onClick: () => {} } });
    vi.advanceTimersByTime(ANNOUNCE_REPEAT_DELAY_MS);
    expect(spoken().polite).toBe('Message archived. Undo');
  });

  it('speaks both of two toasts that become visible at the same time', () => {
    mount();
    toast.error('Upload failed');
    toast.error('Preview unavailable', { duration: 5000 });
    vi.advanceTimersByTime(ANNOUNCE_REPEAT_DELAY_MS);
    expect(spoken().assertive).toBe('Upload failed Preview unavailable');
  });

  it('renders no toast and no container that would speak a second time', () => {
    const el = mount();
    toast.critical('Sync stopped');
    toast.success('Saved');
    const toasts = [...el.querySelectorAll('[data-testid="toast"]')];
    expect(toasts).toHaveLength(2);
    for (const node of toasts) {
      expect(node.getAttribute('role')).not.toBe('alert');
      expect(node.getAttribute('aria-live')).toBe('off');
    }
    expect(el.querySelector('[role="region"]')!.hasAttribute('aria-live')).toBe(false);
  });
});
