// While a modal `<dialog>` is open everything outside it is inert, and Chromium and VoiceOver leave it
// out of the accessibility tree, so a live region under `<body>` goes unannounced. The regions live
// inside the topmost open modal dialog and return when it closes. A page cannot read inertness or the
// accessibility tree: being a descendant of the open dialog is the testable proxy.
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  ANNOUNCE_DEDUPE_WINDOW_MS,
  ANNOUNCE_REPEAT_DELAY_MS,
  announce,
  teardownAnnouncer,
} from './announcer.js';
import { OverlayElement } from './overlays/overlay-element.js';
import { nativeClose } from './native-close.test.support.js';

const politeRegion = (): HTMLElement | null =>
  document.querySelector('[data-sb-live-region="polite"]');
const assertiveRegion = (): HTMLElement | null =>
  document.querySelector('[data-sb-live-region="assertive"]');

beforeAll(() => {
  if (!customElements.get('sb-overlay')) {
    customElements.define('sb-overlay', OverlayElement);
  }
});

beforeEach(() => {
  vi.useFakeTimers();
  teardownAnnouncer();
});

afterEach(() => {
  for (const overlay of document.querySelectorAll('sb-overlay')) overlay.remove();
  document.body.replaceChildren();
  document.documentElement.style.overflow = '';
  teardownAnnouncer();
  vi.useRealTimers();
});

/** Opens a modal the way `dialog()`/`drawer()` do: a close removes the overlay. */
function openModal(title = 'Rename'): { dialog: HTMLDialogElement; overlay: OverlayElement } {
  const overlay = document.createElement('sb-overlay') as OverlayElement;
  Object.assign(overlay, { body: document.createElement('input'), heading: title, open: true });
  overlay.addEventListener('overlay-close', () => overlay.remove());
  document.body.append(overlay);
  return { dialog: overlay.querySelector('dialog')!, overlay };
}

const closeModal = (overlay: OverlayElement): void => {
  overlay.querySelector<HTMLButtonElement>('[data-overlay-close]')!.click();
};

describe('announce() — while a modal dialog is open', () => {
  it('speech written while a modal is open lands in a region inside it', () => {
    announce('Loaded');
    vi.advanceTimersByTime(ANNOUNCE_REPEAT_DELAY_MS);
    const { dialog } = openModal();

    announce('Could not save', { politeness: 'assertive' });
    // Present and empty in its destination before the text is written.
    expect(dialog.contains(assertiveRegion())).toBe(true);
    expect(assertiveRegion()?.textContent).toBe('');
    vi.advanceTimersByTime(ANNOUNCE_REPEAT_DELAY_MS);
    expect(dialog.contains(assertiveRegion())).toBe(true);
    expect(assertiveRegion()?.textContent).toBe('Could not save');
  });

  it('creates the regions inside the modal when the first announcement arrives while it is open', () => {
    const { dialog } = openModal();
    announce('Hello');
    expect(dialog.contains(politeRegion())).toBe(true);
    expect(dialog.contains(assertiveRegion())).toBe(true);
    expect(document.querySelectorAll('[data-sb-live-region]')).toHaveLength(2);
    vi.advanceTimersByTime(ANNOUNCE_REPEAT_DELAY_MS);
    expect(politeRegion()?.textContent).toBe('Hello');
  });

  it('moves the regions in as the modal opens, empty, and a pending write lands there', () => {
    announce('Spoken');
    vi.advanceTimersByTime(ANNOUNCE_REPEAT_DELAY_MS);
    announce('Pending', { politeness: 'assertive' });
    const polite = politeRegion();

    const { dialog } = openModal();
    // The same instances, moved without waiting for the next announcement.
    expect(politeRegion()).toBe(polite);
    expect(polite?.parentNode).toBe(dialog);
    expect(assertiveRegion()?.parentNode).toBe(dialog);
    // Not re-inserted carrying the text it already spoke.
    expect(polite?.textContent).toBe('');
    vi.advanceTimersByTime(ANNOUNCE_REPEAT_DELAY_MS);
    expect(assertiveRegion()?.textContent).toBe('Pending');
    expect(dialog.contains(assertiveRegion())).toBe(true);
  });

  it('returns the regions to the body when the modal closes, still one pair', () => {
    announce('Before');
    const polite = politeRegion();
    const { dialog, overlay } = openModal();
    expect(polite?.parentNode).toBe(dialog);
    closeModal(overlay);

    expect(politeRegion()).toBe(polite);
    expect(polite?.parentNode).toBe(document.body);
    expect(assertiveRegion()?.parentNode).toBe(document.body);
    // The write pending across both moves lands in the region at home.
    vi.advanceTimersByTime(ANNOUNCE_REPEAT_DELAY_MS);
    expect(polite?.textContent).toBe('Before');
    expect(document.querySelectorAll('[data-sb-live-region]')).toHaveLength(2);
  });

  it('returns a region a consumer mounted to its original container', () => {
    const shell = document.createElement('main');
    const own = document.createElement('div');
    own.setAttribute('data-sb-live-region', 'polite');
    const after = document.createElement('p');
    shell.append(own, after);
    document.body.append(shell);
    announce('Hello');

    const { dialog, overlay } = openModal();
    expect(own.parentNode).toBe(dialog);
    closeModal(overlay);
    expect([...shell.children]).toEqual([own, after]);
  });

  it('follows stacked modals: the topmost wins, and closing it hands the regions down', () => {
    announce('Hello');
    const outer = openModal('Outer');
    const inner = openModal('Inner');
    expect(politeRegion()?.parentNode).toBe(inner.dialog);
    expect(assertiveRegion()?.parentNode).toBe(inner.dialog);
    closeModal(inner.overlay);
    expect(politeRegion()?.parentNode).toBe(outer.dialog);
    closeModal(outer.overlay);
    expect(politeRegion()?.parentNode).toBe(document.body);
  });

  it('returns the regions when the modal closes natively, not through the element', async () => {
    announce('Hello');
    const { dialog } = openModal();
    expect(politeRegion()?.parentNode).toBe(dialog);
    await nativeClose(dialog);
    expect(politeRegion()?.parentNode).toBe(document.body);
  });

  it('returns the regions to the document when the overlay hosting them is removed while open', () => {
    announce('Hello');
    const polite = politeRegion();
    const { dialog, overlay } = openModal();
    expect(polite?.parentNode).toBe(dialog);
    overlay.remove();
    expect(politeRegion()).toBe(polite);
    expect(polite?.parentNode).toBe(document.body);
    expect(assertiveRegion()?.parentNode).toBe(document.body);
  });

  it('puts the regions back in the document on the next announcement when the dialog element alone is removed', () => {
    announce('Hello');
    vi.advanceTimersByTime(ANNOUNCE_REPEAT_DELAY_MS);
    const { dialog } = openModal();
    expect(politeRegion()?.parentNode).toBe(dialog);
    dialog.remove();
    announce('Next');
    expect(politeRegion()?.parentNode).toBe(document.body);
    vi.advanceTimersByTime(ANNOUNCE_REPEAT_DELAY_MS);
    expect(politeRegion()?.textContent).toBe('Next');
  });

  it('a non-modal overlay does not attract the regions', () => {
    announce('Hello');
    const showModal = Object.getOwnPropertyDescriptor(HTMLDialogElement.prototype, 'showModal')!;
    const modal = openModal('Modal');
    Object.defineProperty(HTMLDialogElement.prototype, 'showModal', {
      configurable: true,
      value: undefined,
    });
    try {
      const plain = openModal('Plain');
      expect(plain.dialog.hasAttribute('open')).toBe(true);
      announce('Over the plain one');
      expect(politeRegion()?.parentNode).toBe(modal.dialog);
    } finally {
      Object.defineProperty(HTMLDialogElement.prototype, 'showModal', showModal);
    }
  });

  it('still de-dupes the same event described twice across a move', () => {
    announce('Saved');
    vi.advanceTimersByTime(ANNOUNCE_REPEAT_DELAY_MS);
    openModal();
    vi.advanceTimersByTime(ANNOUNCE_DEDUPE_WINDOW_MS / 2);
    // A second source inside the window: suppressed, so the region that moved in empty stays empty.
    announce('Saved');
    vi.advanceTimersByTime(ANNOUNCE_REPEAT_DELAY_MS);
    expect(politeRegion()?.textContent).toBe('');
  });
});
