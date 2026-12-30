// Tests for the single announcer primitive. packages/view/DESIGN.md, `announcer.ts`, gives the design
// rationale; this file proves that the two distinct problems the module solves do not cancel each
// other out:
//   1. the "same text does not speak again" DOM trap (AC3): a deliberate repeat arriving after the
//      de-dupe window must re-announce.
//   2. cross-source de-duplication (AC4): an identical message arriving from a second source within
//      the de-dupe window must be suppressed, not spoken twice.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  ANNOUNCE_DEDUPE_WINDOW_MS,
  ANNOUNCE_REPEAT_DELAY_MS,
  announce,
  mountAnnouncer,
  teardownAnnouncer,
} from './announcer.js';

function politeRegion(): Element | null {
  return document.querySelector('[data-sb-live-region="polite"]');
}

function assertiveRegion(): Element | null {
  return document.querySelector('[data-sb-live-region="assertive"]');
}

beforeEach(() => {
  vi.useFakeTimers();
  teardownAnnouncer();
});

afterEach(() => {
  teardownAnnouncer();
  vi.useRealTimers();
});

describe('announce() — region lifecycle (AC1, AC2)', () => {
  it('creates a polite and an assertive live region, visually hidden but in the a11y tree', () => {
    announce('Hello');
    const polite = politeRegion();
    const assertive = assertiveRegion();
    expect(polite).not.toBeNull();
    expect(assertive).not.toBeNull();
    expect(polite?.getAttribute('aria-live')).toBe('polite');
    expect(assertive?.getAttribute('aria-live')).toBe('assertive');
    // `role="alert"` beside it makes NVDA with Firefox speak every message twice (#451).
    expect(assertive?.hasAttribute('role')).toBe(false);
    expect(polite?.getAttribute('role')).toBe('status');
    // Visually hidden via the repo's existing sr-only convention — never `hidden`/`display:none`,
    // which would remove the node from the accessibility tree entirely.
    expect(polite?.classList.contains('sb:sr-only')).toBe(true);
    expect(assertive?.classList.contains('sb:sr-only')).toBe(true);
    expect(polite?.hasAttribute('hidden')).toBe(false);
    expect(assertive?.hasAttribute('hidden')).toBe(false);
  });

  it('is clipped to one pixel with no stylesheet loaded, so it never shows as page text', () => {
    announce('Hello');
    announce('Alert', { politeness: 'assertive' });
    for (const region of [politeRegion(), assertiveRegion()]) {
      expect(region).not.toBeNull();
      const style = getComputedStyle(region as Element);
      expect(style.position).toBe('absolute');
      expect(style.width).toBe('1px');
      expect(style.height).toBe('1px');
      expect(style.overflow).toBe('hidden');
      expect(style.whiteSpace).toBe('nowrap');
      expect(style.display).not.toBe('none');
      expect(style.visibility).not.toBe('hidden');
      // Written through the CSSOM: no `style` attribute in markup for a CSP to block is needed, and
      // the declarations are on the element itself rather than on a class.
      expect((region as HTMLElement).style.getPropertyValue('clip-path')).toBe('inset(50%)');
    }
  });

  it('is idempotent: two calls (simulating two independent modules) create exactly one region pair', () => {
    announce('First');
    announce('Second', { politeness: 'assertive' });
    expect(document.querySelectorAll('[data-sb-live-region="polite"]')).toHaveLength(1);
    expect(document.querySelectorAll('[data-sb-live-region="assertive"]')).toHaveLength(1);
  });

  it('mounts the region in the DOM BEFORE writing text — the first announcement is not swallowed', () => {
    announce('Welcome');
    // Synchronously after the call, the region already exists (mounted before its content mutates)
    // but has not yet received the text — the write is deferred to a later task, exactly the
    // pre-exist-then-mutate shape that avoids the "inserted with its text" swallow.
    const polite = politeRegion();
    expect(polite).not.toBeNull();
    expect(polite?.textContent).toBe('');
    vi.advanceTimersByTime(ANNOUNCE_REPEAT_DELAY_MS);
    expect(polite?.textContent).toBe('Welcome');
  });
});

describe('announce() — politeness selection (AC5, AC7)', () => {
  it('defaults to polite when no politeness is given', () => {
    announce('Saved');
    vi.advanceTimersByTime(ANNOUNCE_REPEAT_DELAY_MS);
    expect(politeRegion()?.textContent).toBe('Saved');
    expect(assertiveRegion()?.textContent).toBe('');
  });

  it('routes an explicit assertive announcement to the assertive region only', () => {
    announce('Connection lost', { politeness: 'assertive' });
    vi.advanceTimersByTime(ANNOUNCE_REPEAT_DELAY_MS);
    expect(assertiveRegion()?.textContent).toBe('Connection lost');
    expect(politeRegion()?.textContent).toBe('');
  });
});

describe('announce() — the "same text does not speak again" trap (AC3)', () => {
  it('re-announces a deliberately repeated identical message once the de-dupe window has elapsed', () => {
    announce('Saved');
    vi.advanceTimersByTime(ANNOUNCE_REPEAT_DELAY_MS);
    expect(politeRegion()?.textContent).toBe('Saved');

    vi.advanceTimersByTime(ANNOUNCE_DEDUPE_WINDOW_MS + 1);
    announce('Saved');
    // The region is cleared synchronously (a real DOM mutation distinct from the previous "Saved"
    // text) before the deferred re-write — proving the mechanism runs again rather than silently
    // no-op'ing because the text is unchanged.
    expect(politeRegion()?.textContent).toBe('');
    vi.advanceTimersByTime(ANNOUNCE_REPEAT_DELAY_MS);
    expect(politeRegion()?.textContent).toBe('Saved');
  });
});

describe('announce() — cross-source de-duplication (AC4)', () => {
  it('suppresses an identical message arriving from a second source within the de-dupe window', () => {
    announce('Failed to save changes'); // source A (e.g. a durable inline error)
    vi.advanceTimersByTime(ANNOUNCE_REPEAT_DELAY_MS);
    expect(politeRegion()?.textContent).toBe('Failed to save changes');

    vi.advanceTimersByTime(ANNOUNCE_DEDUPE_WINDOW_MS / 2);
    announce('Failed to save changes'); // source B (e.g. a supplemental toast), same failure
    // No new clear-then-set cycle: the text never goes back to empty, and no timer is left pending.
    expect(politeRegion()?.textContent).toBe('Failed to save changes');
    vi.advanceTimersByTime(ANNOUNCE_REPEAT_DELAY_MS);
    expect(politeRegion()?.textContent).toBe('Failed to save changes');
  });

  it('does NOT suppress a genuinely different message that follows a suppressed duplicate — the two mechanisms do not cancel each other out', () => {
    announce('A');
    vi.advanceTimersByTime(ANNOUNCE_REPEAT_DELAY_MS);
    announce('A'); // suppressed (within window)
    announce('B'); // unrelated, must still announce
    vi.advanceTimersByTime(ANNOUNCE_REPEAT_DELAY_MS);
    expect(politeRegion()?.textContent).toBe('B');
  });

  it('does not de-dupe across politeness channels — the same text on polite and assertive both speak', () => {
    announce('Offline');
    vi.advanceTimersByTime(ANNOUNCE_REPEAT_DELAY_MS);
    announce('Offline', { politeness: 'assertive' });
    vi.advanceTimersByTime(ANNOUNCE_REPEAT_DELAY_MS);
    expect(politeRegion()?.textContent).toBe('Offline');
    expect(assertiveRegion()?.textContent).toBe('Offline');
  });
});

describe('announce() — different messages at the same time', () => {
  it('speaks a message and the one that follows before it is written, in order', () => {
    announce('Saved');
    vi.advanceTimersByTime(ANNOUNCE_REPEAT_DELAY_MS / 2);
    announce('Loading');
    announce('Saved'); // a second source of the first message
    vi.advanceTimersByTime(ANNOUNCE_REPEAT_DELAY_MS / 2);
    expect(politeRegion()?.textContent).toBe('Saved Loading');

    // The next message is alone again.
    announce('Loaded');
    vi.advanceTimersByTime(ANNOUNCE_REPEAT_DELAY_MS);
    expect(politeRegion()?.textContent).toBe('Loaded');
  });
});

describe('mountAnnouncer()', () => {
  it('mounts the empty pair once, and announce() uses it', () => {
    mountAnnouncer();
    mountAnnouncer();
    const polite = politeRegion();
    expect(polite?.textContent).toBe('');
    expect(document.querySelectorAll('[data-sb-live-region]')).toHaveLength(2);
    announce('Hello');
    vi.advanceTimersByTime(ANNOUNCE_REPEAT_DELAY_MS);
    expect(politeRegion()).toBe(polite);
    expect(polite?.textContent).toBe('Hello');
  });
});

describe('announce() — teardown (AC7)', () => {
  it('removes the mounted regions and leaves no pending timers', () => {
    announce('Hello');
    teardownAnnouncer();
    expect(politeRegion()).toBeNull();
    expect(assertiveRegion()).toBeNull();
    // Advancing time after teardown must not throw or write into a detached node.
    expect(() =>
      vi.advanceTimersByTime(ANNOUNCE_REPEAT_DELAY_MS + ANNOUNCE_DEDUPE_WINDOW_MS)
    ).not.toThrow();
  });

  it('recreates a fresh region pair on the next announce() after teardown', () => {
    announce('Hello');
    teardownAnnouncer();
    announce('Hello again');
    vi.advanceTimersByTime(ANNOUNCE_REPEAT_DELAY_MS);
    expect(politeRegion()?.textContent).toBe('Hello again');
    expect(document.querySelectorAll('[data-sb-live-region="polite"]')).toHaveLength(1);
  });

  it('tearing down mid-flight (before the deferred write fires) does not throw and does not leave a stale timer firing later', () => {
    announce('Mid-flight');
    // Deliberately do not advance timers before tearing down.
    expect(() => teardownAnnouncer()).not.toThrow();
    expect(() => vi.runAllTimers()).not.toThrow();
  });
});

// Frameworks that swap the whole <body> (Turbo Drive, htmx, Astro view transitions) detach the
// mounted regions without calling `teardownAnnouncer()`; the next `announce()` must put them back.
describe('announce() — regions detached from the document', () => {
  function replaceBody(init?: (body: HTMLElement) => void): HTMLElement {
    const next = document.createElement('body');
    init?.(next);
    document.documentElement.replaceChild(next, document.body);
    return next;
  }

  it('re-mounts the live regions after document.body is replaced and speaks the next message', () => {
    announce('first');
    vi.advanceTimersByTime(ANNOUNCE_REPEAT_DELAY_MS);
    const polite = politeRegion();
    const assertive = assertiveRegion();
    expect(polite?.textContent).toBe('first');

    replaceBody();
    expect(politeRegion()).toBeNull();

    announce('second');
    // Re-mounted before the clear-then-set step, as the same instances: nothing is rebuilt.
    expect(politeRegion()).toBe(polite);
    expect(assertiveRegion()).toBe(assertive);
    expect(politeRegion()?.parentElement).toBe(document.body);
    vi.advanceTimersByTime(ANNOUNCE_REPEAT_DELAY_MS);
    expect(politeRegion()?.textContent).toBe('second');
    expect(document.querySelectorAll('[data-sb-live-region]')).toHaveLength(2);
  });

  it('re-appends a region removed individually', () => {
    announce('one');
    announce('urgent', { politeness: 'assertive' });
    vi.advanceTimersByTime(ANNOUNCE_REPEAT_DELAY_MS);
    const polite = politeRegion();
    const assertive = assertiveRegion();

    polite?.remove();
    announce('two');
    vi.advanceTimersByTime(ANNOUNCE_REPEAT_DELAY_MS);

    expect(politeRegion()).toBe(polite);
    expect(politeRegion()?.textContent).toBe('two');
    // The region that stayed connected is untouched.
    expect(assertiveRegion()).toBe(assertive);
    expect(assertiveRegion()?.textContent).toBe('urgent');
    expect(document.querySelectorAll('[data-sb-live-region]')).toHaveLength(2);
  });

  it('writes a repeat timer pending across the replacement into the connected region', () => {
    announce('pending');
    const polite = politeRegion();
    expect(polite?.textContent).toBe('');

    replaceBody();
    // A call on the other channel re-mounts both regions without touching the polite timer.
    announce('other', { politeness: 'assertive' });
    expect(polite?.isConnected).toBe(true);

    vi.advanceTimersByTime(ANNOUNCE_REPEAT_DELAY_MS);
    expect(politeRegion()).toBe(polite);
    expect(politeRegion()?.textContent).toBe('pending');
  });

  it('speaks a repeat of the last message after the replacement instead of de-duping it', () => {
    announce('Saved');
    vi.advanceTimersByTime(ANNOUNCE_REPEAT_DELAY_MS);

    replaceBody();
    // Still inside the de-dupe window, but the connected region has not carried this text.
    vi.advanceTimersByTime(ANNOUNCE_DEDUPE_WINDOW_MS / 2);
    announce('Saved');
    vi.advanceTimersByTime(ANNOUNCE_REPEAT_DELAY_MS);
    expect(politeRegion()?.textContent).toBe('Saved');
  });

  it('still de-dupes a repeat whose write is pending across the replacement', () => {
    announce('Saved');
    const polite = politeRegion();
    const elapsed = ANNOUNCE_REPEAT_DELAY_MS / 2;
    vi.advanceTimersByTime(elapsed);

    replaceBody();
    announce('Saved'); // same event described twice; the first write is still pending
    // The suppressed duplicate neither restarts nor cancels the pending write: it lands on schedule.
    vi.advanceTimersByTime(ANNOUNCE_REPEAT_DELAY_MS - elapsed);
    expect(polite?.isConnected).toBe(true);
    expect(polite?.textContent).toBe('Saved');
  });

  it('re-mounts a region empty, so the previous message is not re-inserted with its text', () => {
    announce('Stale');
    vi.advanceTimersByTime(ANNOUNCE_REPEAT_DELAY_MS);
    const polite = politeRegion();
    expect(polite?.textContent).toBe('Stale');

    polite?.remove();
    announce('Fresh', { politeness: 'assertive' });
    expect(politeRegion()).toBe(polite);
    expect(politeRegion()?.textContent).toBe('');
  });

  it('reuses a region a consumer mounted before the first announcement', () => {
    const own = document.createElement('div');
    own.setAttribute('data-sb-live-region', 'polite');
    document.body.append(own);

    announce('Hello');
    vi.advanceTimersByTime(ANNOUNCE_REPEAT_DELAY_MS);
    expect(document.querySelectorAll('[data-sb-live-region="polite"]')).toHaveLength(1);
    expect(politeRegion()).toBe(own);
    expect(own.textContent).toBe('Hello');
  });

  it('reuses a matching region that the replacement body already holds instead of adding a second one', () => {
    announce('first');
    vi.advanceTimersByTime(ANNOUNCE_REPEAT_DELAY_MS);

    const own = document.createElement('div');
    own.setAttribute('data-sb-live-region', 'polite');
    replaceBody((body) => body.append(own));

    announce('second');
    vi.advanceTimersByTime(ANNOUNCE_REPEAT_DELAY_MS);
    expect(document.querySelectorAll('[data-sb-live-region="polite"]')).toHaveLength(1);
    expect(politeRegion()).toBe(own);
    expect(own.textContent).toBe('second');
  });

  it('keeps announcing through repeated body replacements', () => {
    for (const message of ['one', 'two', 'three']) {
      announce(message);
      vi.advanceTimersByTime(ANNOUNCE_REPEAT_DELAY_MS + ANNOUNCE_DEDUPE_WINDOW_MS);
      expect(politeRegion()?.textContent).toBe(message);
      replaceBody();
    }
    expect(document.querySelectorAll('[data-sb-live-region]')).toHaveLength(0);
    announce('four');
    vi.advanceTimersByTime(ANNOUNCE_REPEAT_DELAY_MS);
    expect(politeRegion()?.textContent).toBe('four');
  });
});

describe('announce() — ignores empty messages', () => {
  it('does not mount or write anything for an empty string', () => {
    announce('');
    expect(politeRegion()).toBeNull();
  });
});

// VoiceOver says nothing of a message written before it has taken in a new page (#458).
describe('announce() — while the page is new', () => {
  const loadedAt = (loadEventStart: number): void => {
    vi.spyOn(performance, 'getEntriesByType').mockReturnValue([
      { loadEventStart } as PerformanceNavigationTiming,
    ]);
  };

  beforeEach(() => {
    vi.advanceTimersByTime(10); // 0 is what the entry holds until the page has loaded
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('holds messages back for a second while the page is loading, and speaks them together', () => {
    loadedAt(0);
    announce('Loading messages');
    vi.advanceTimersByTime(900);
    expect(politeRegion()?.textContent).toBe('');
    announce('Saved');
    vi.advanceTimersByTime(100);
    expect(politeRegion()?.textContent).toBe('Loading messages Saved');
  });

  it('waits only for what is left of the second after the page has loaded', () => {
    loadedAt(performance.now());
    vi.advanceTimersByTime(600);
    announce('Loading messages');
    vi.advanceTimersByTime(399);
    expect(politeRegion()?.textContent).toBe('');
    vi.advanceTimersByTime(1);
    expect(politeRegion()?.textContent).toBe('Loading messages');
  });

  it('does not wait once the page has been there for a while', () => {
    loadedAt(performance.now());
    vi.advanceTimersByTime(5000);
    announce('Saved');
    vi.advanceTimersByTime(ANNOUNCE_REPEAT_DELAY_MS);
    expect(politeRegion()?.textContent).toBe('Saved');
  });
});
