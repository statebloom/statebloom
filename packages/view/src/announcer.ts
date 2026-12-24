// The announcer primitive for StateBloom live regions. Consumers that speak a transient message to a
// screen reader (a form error, a save confirmation) call `announce(message, options)` instead of
// authoring their own `aria-live` element, so two surfaces reacting to one event do not both speak.
//
// One polite/assertive pair of live regions is created lazily on first use and mounted directly on
// `document.body`: once per document, as a module-level singleton, and present in the DOM (empty)
// before any text is written into them. Every `announce()` first puts each region where it must be,
// and `ensureRegions` is the one place that decides it:
//   - Detached: a framework that swaps or empties `<body>` (Turbo Drive, htmx, Astro view
//     transitions) detaches the pair without telling this module, and a write into a detached
//     element is never spoken. The region is re-appended to `document.body`.
//   - A modal dialog open: everything outside the topmost open modal `<dialog>` is inert, and
//     Chromium and VoiceOver leave it out of the accessibility tree, so the region moves into that
//     dialog, and back to where it was once no modal is open (`open-modals.ts`). This also runs as a
//     modal opens or closes, not only on the next `announce()`.
// A move keeps the same element, so a pending repeat write lands in the moved one, and empties it
// first, so the region never enters its destination carrying old text; both happen before the
// clear-then-set step runs.
//
// Two rules; read them before touching the de-dupe or repeat logic:
//   1. Same text speaks again. `announce()` clears the region's `textContent` synchronously, then
//      writes the message {@link ANNOUNCE_REPEAT_DELAY_MS} later: two mutations instead of one
//      no-op mutation. Do not append a varying invisible character instead.
//   2. Cross-source de-duplication. Per politeness channel, the same text within
//      {@link ANNOUNCE_DEDUPE_WINDOW_MS} of the last accepted call is suppressed before the
//      clear-then-set step. The window (500ms) stays much larger than the repeat delay (50ms); the
//      same text after the window is a new announcement. `announcer.test.ts` covers both, including
//      that a suppressed duplicate does not swallow the unrelated announcement that follows it.
//
// Different messages do not replace each other before they are spoken: one that arrives on a channel
// while its write is still pending joins that write (a "Saved" toast and the spinner of the reload it
// triggers), and the region then holds both.
//
// While a page loads, and for {@link PAGE_SETTLE_MS} after, messages wait and are then written together.
//
// Mounting. A region that enters the page moments before its text can still be missed, so an app, or a
// component that will speak later (`toaster-element.ts`), mounts the pair ahead with
// `mountAnnouncer()`. Without that call the first `announce()` mounts it.
//
// Assertive is reserved. `politeness: 'assertive'` interrupts whatever the screen reader is reading;
// use it only when missing the interruption would cause real harm (a session about to expire). Most
// errors want a durable surface (an inline error, a field's `role="alert"` text) plus a `polite`
// announcement, or none.
//
// No document, no throw: under `typeof document === 'undefined'`, `announce()`, `mountAnnouncer()`
// and `teardownAnnouncer()` are no-ops (the same guard as `define-unregistered-element-check.ts`).
//
// Rationale and trade-offs: packages/view/DESIGN.md, `announcer.ts`.

/** Explicit live-region politeness. See the module header for when `'assertive'` is (and is not) the
 * right choice; most transient messages, including error text, want `'polite'`. */
export type AnnouncePoliteness = 'polite' | 'assertive';

/** Options for {@link announce}. */
export interface AnnounceOptions {
  /** Which live region to speak into. Default `'polite'`. */
  politeness?: AnnouncePoliteness;
}

/**
 * The cross-source de-duplication window: an identical message arriving on the same politeness
 * channel within this many milliseconds of the previous acceptance is suppressed. Sized to collapse
 * "the same failure, described by two independent call sites within one render/reaction pass" (a
 * durable inline error and a supplemental toast reacting to one failed request typically land
 * within a few tens of milliseconds of each other) while staying far short of "the user encountered
 * this again" (a deliberate retry is realistically seconds later). Independent of {@link
 * ANNOUNCE_REPEAT_DELAY_MS}: the two constants solve different problems; see the module header.
 */
export const ANNOUNCE_DEDUPE_WINDOW_MS = 500;

/**
 * The clear-then-set delay for the "same text does not speak again" problem: `announce()` clears
 * the
 * target region's `textContent` synchronously, then re-writes the message this many milliseconds
 * later. Long enough that the clear and the set are observably two separate tasks (not coalesced into
 * one microtask-batched mutation), short enough to be imperceptible as announcement lag.
 */
export const ANNOUNCE_REPEAT_DELAY_MS = 50;

/**
 * How long after a page has loaded a message waits. VoiceOver with Safari does not listen to live
 * regions until it has taken in the new page: a message written as the page was built was never said,
 * and one written 500 ms later always was (#458). A larger page takes it longer.
 */
const PAGE_SETTLE_MS = 1000;

/** What is left of {@link PAGE_SETTLE_MS}; the whole of it while the page is still loading. */
function pageSettleDelay(): number {
  // A DOM simulation and a faked clock have no navigation entry, and nobody who listens. jsdom has no
  // such method either.
  const { getEntriesByType } = performance as Partial<Performance>;
  const [navigation] = (getEntriesByType?.call(performance, 'navigation') ??
    []) as PerformanceNavigationTiming[];
  if (navigation === undefined) return 0;
  const loaded = navigation.loadEventStart;
  return loaded === 0 ? PAGE_SETTLE_MS : loaded + PAGE_SETTLE_MS - performance.now();
}

interface RegionState {
  el: HTMLElement;
  /** Where the region was before the first open modal dialog took it; `null` while it is in none. */
  home: { readonly next: ChildNode | null; readonly parent: ParentNode } | null;
  lastAcceptedAt: number;
  lastMessage: string | null;
  /** The messages the pending write will put in the region, in the order they came; else empty. */
  pending: string[];
  repeatTimer: ReturnType<typeof setTimeout> | null;
}

interface Regions {
  readonly assertive: RegionState;
  readonly polite: RegionState;
  readonly unsubscribeOpenModals: () => void;
}

import { subscribeOpenModals, topmostOpenModal } from './open-modals.js';
import { applyVisuallyHidden, visuallyHiddenClass } from './visually-hidden.js';

// Module-level singleton, created once per document. `undefined` until the first `announce()`
// call lazily creates it; cleared by `teardownAnnouncer()`.
let regions: Regions | undefined;

function findMountedRegion(politeness: AnnouncePoliteness): HTMLElement | null {
  return document.querySelector<HTMLElement>(`[data-sb-live-region="${politeness}"]`);
}

function createRegion(politeness: AnnouncePoliteness): HTMLElement {
  // Idempotency guard: if a region with this marker already exists (e.g. a second copy of this
  // module was loaded, or a previous instance's teardown raced), reuse it rather than mounting a
  // second live region for the same politeness. Two modules calling announce() must not create two
  // region pairs.
  const existing = findMountedRegion(politeness);
  if (existing) return existing;

  const el = document.createElement('div');
  el.setAttribute('data-sb-live-region', politeness);
  el.setAttribute('aria-live', politeness);
  el.setAttribute('aria-atomic', 'true');
  // No `role="alert"` on the assertive region: with it, NVDA with Firefox speaks the changed text and
  // then the alert (#451). See DESIGN.md, `announcer.ts`.
  if (politeness === 'polite') el.setAttribute('role', 'status');
  // Visually hidden but present in the accessibility tree. The declarations are written through the
  // CSSOM, so the region is hidden in an app with no stylesheet (a scaffolded project ships none)
  // and under a CSP that forbids inline styles; `sr-only` stays as an additive class hook for a
  // consumer's own selectors. Never `hidden`/`display:none`, which would remove the node from the
  // accessibility tree.
  applyVisuallyHidden(el);
  el.className = visuallyHiddenClass();
  // Mounted empty, before any text is written; see `writeMessage` below.
  document.body.append(el);
  return el;
}

/** Moves a region, emptied first so it never enters its destination carrying the text it last spoke. */
function moveRegion(el: HTMLElement, parent: ParentNode, before: ChildNode | null): void {
  el.textContent = '';
  parent.insertBefore(el, before);
}

/** Puts a region where the next write must go (see the module header).
 *
 * Detached: applies the same marker de-dupe as {@link createRegion}. When the document already holds
 * a region for this politeness (a replacement `<body>` that carries one), that element is adopted
 * instead of mounting a second; otherwise the same element is re-appended to `document.body`. A
 * region with a repeat write still pending keeps its `lastMessage`, because that write lands in the
 * live element; otherwise `lastMessage` resets, since nothing was spoken there and the de-dupe
 * window would swallow a repeat of the last message.
 *
 * A modal open: the region moves into the topmost open modal dialog, remembering where it was, and
 * returns there (or to `document.body`, when that container has left the document) once none is
 * open. A move between connected places keeps `lastMessage`: the text was spoken where it was. */
function placeRegion(state: RegionState, politeness: AnnouncePoliteness): void {
  if (!state.el.isConnected) {
    // Wherever it was before a modal took it no longer applies once the region left the document.
    state.home = null;
    const mounted = findMountedRegion(politeness);
    if (mounted) {
      state.el = mounted;
    } else {
      moveRegion(state.el, document.body, null);
    }
    if (state.repeatTimer === null) state.lastMessage = null;
  }
  const modal = topmostOpenModal();
  if (modal) {
    const parent = state.el.parentNode;
    if (parent === modal) return;
    if (state.home === null && parent !== null) {
      state.home = { next: state.el.nextSibling, parent };
    }
    moveRegion(state.el, modal, null);
  } else if (state.home) {
    const { next, parent } = state.home;
    state.home = null;
    if (parent.isConnected) {
      moveRegion(state.el, parent, next?.parentNode === parent ? next : null);
    } else {
      moveRegion(state.el, document.body, null);
    }
  }
}

function createRegionState(politeness: AnnouncePoliteness): RegionState {
  return {
    el: createRegion(politeness),
    home: null,
    lastMessage: null,
    lastAcceptedAt: -Infinity,
    pending: [],
    repeatTimer: null,
  };
}

function ensureRegions(): Regions | undefined {
  if (typeof document === 'undefined') return undefined;
  regions ??= {
    polite: createRegionState('polite'),
    assertive: createRegionState('assertive'),
    // A modal opening or closing re-places the pair at once, so a repeat write pending across it
    // lands inside the dialog (or back home) rather than in an inert or hidden region.
    unsubscribeOpenModals: subscribeOpenModals(() => {
      ensureRegions();
    }),
  };
  // Both regions are re-checked on every call, so one removed on its own is put back too, and
  // before `announce()` reaches the clear-then-set step.
  placeRegion(regions.polite, 'polite');
  placeRegion(regions.assertive, 'assertive');
  return regions;
}

/** Clears `state.el`'s text synchronously, then writes `message` after {@link ANNOUNCE_REPEAT_DELAY_MS}
 * (the clear-then-set step; see the module header), or once the page has settled when that is later. A write already pending for this region takes
 * `message` along instead. */
function writeMessage(state: RegionState, message: string): void {
  state.pending.push(message);
  if (state.repeatTimer !== null) return;
  state.el.textContent = '';
  state.repeatTimer = setTimeout(
    () => {
      state.repeatTimer = null;
      state.el.textContent = state.pending.join(' ');
      state.pending = [];
    },
    Math.max(ANNOUNCE_REPEAT_DELAY_MS, pageSettleDelay())
  );
}

/**
 * Mount the shared live-region pair, empty, before there is anything to announce. A screen reader can
 * miss text written into a region that has only just entered the page, so call this once when the app
 * starts if its first announcement matters. `<sb-toaster>` calls it when it connects. Safe to call
 * repeatedly; a no-op when there is no `document`.
 */
export function mountAnnouncer(): void {
  ensureRegions();
}

/**
 * Speak `message` to screen readers via the shared polite/assertive live-region pair (created
 * lazily on first call). A no-op for an empty string, and a no-op (never a throw) when there is no
 * `document` (SSR/non-DOM hosts).
 *
 * De-duplicates: an identical message on the same {@link AnnouncePoliteness} channel within
 * {@link ANNOUNCE_DEDUPE_WINDOW_MS} of the previous one is suppressed. A repeat arriving after that
 * window re-announces via the clear-then-set step. See packages/view/DESIGN.md for why these are separate
 * problems that do not cancel each other out. Different messages on one channel within
 * {@link ANNOUNCE_REPEAT_DELAY_MS} are spoken together, in order.
 */
export function announce(message: string, options?: AnnounceOptions): void {
  if (message === '') return;
  const live = ensureRegions();
  if (!live) return;

  const politeness = options?.politeness ?? 'polite';
  const state = live[politeness];
  const now = Date.now();

  // Same message from a second source, still waiting to be written or within the window: suppressed.
  if (state.pending.includes(message)) return;
  if (state.lastMessage === message && now - state.lastAcceptedAt < ANNOUNCE_DEDUPE_WINDOW_MS) {
    return;
  }

  state.lastMessage = message;
  state.lastAcceptedAt = now;
  writeMessage(state, message);
}

/**
 * Teardown for tests and hot reload: removes the mounted region pair from the DOM, cancels any
 * pending repeat-write timer, and resets the module-level singleton so the next `announce()` call
 * mounts a fresh pair. Safe to call repeatedly, before any `announce()` call, or with no `document`.
 */
export function teardownAnnouncer(): void {
  if (typeof document === 'undefined') {
    regions = undefined;
    return;
  }
  if (regions) {
    regions.unsubscribeOpenModals();
    for (const state of [regions.polite, regions.assertive]) {
      if (state.repeatTimer !== null) clearTimeout(state.repeatTimer);
      state.el.remove();
    }
  }
  // Also sweep any marked regions the singleton does not track (e.g. a region created by a
  // duplicate module instance before this one's teardown ran).
  for (const stray of document.querySelectorAll('[data-sb-live-region]')) {
    stray.remove();
  }
  regions = undefined;
}
