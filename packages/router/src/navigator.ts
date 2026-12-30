import type { Dispose } from '@statebloom/view/signals';
import { createPath, parsePath, type Location } from './location.js';
import { shouldInterceptNavigateEvent } from './intercept.js';
import { PLACEHOLDER_ORIGIN, resolveSameOrigin } from './same-origin.js';
import { focusTransiently } from './transient-focus.js';

/** Options of {@link RouterNavigator.navigate}. */
export interface NavigateOptions {
  /** Replace the current history entry instead of adding one. */
  readonly replace?: boolean;
  /**
   * What the navigation does to the viewport. `'auto'` (the default) goes to the target's fragment,
   * or to the top of the document. `'preserve'` leaves the scroll position alone, also for a target
   * with a fragment: use it when the view stays and only its URL changes, as for a filter or a sort
   * order. With `replace`, a scroll the current navigation still has to do, such as the restore of a
   * view that is loading, is kept too. The memory navigator has no viewport and ignores it.
   */
  readonly scroll?: 'auto' | 'preserve';
  /**
   * Stored as a structured clone, as `history.pushState()` stores it, so changing the passed object
   * afterwards does not change the entry. A value that cannot be cloned throws a `DataCloneError`
   * before the navigation.
   */
  readonly state?: unknown;
}

/**
 * The surface the router reads and writes: the current location, `navigate`, `go`, `createHref`,
 * `subscribe` and `dispose`. {@link createMemoryNavigator}, {@link createHistoryNavigator} and
 * {@link createNavigationApiNavigator} each implement it, so a host picks the one that fits its
 * environment and the rest of its router code does not change.
 */
export interface RouterNavigator {
  /**
   * The href for `to`. Throws a `TypeError`, as {@link RouterNavigator.navigate} does, when `to`
   * resolves to another origin.
   */
  createHref(to: string): string;
  /**
   * Detach the navigator: remove every listener it added to `window` or the `Navigation` object, so
   * creating several navigators on one window does not accumulate them. A disposed navigator's
   * `getLocation()` does not follow traversals and its subscribers are not notified of them.
   * Idempotent. A no-op for the memory navigator, which adds none.
   */
  dispose(): void;
  getLocation(): Location;
  /**
   * Move `delta` entries back (negative) or forward. A fraction is dropped, and `0`, `NaN` and
   * infinity do nothing.
   */
  go(delta: number): void;
  /**
   * Navigate to `to`, resolved against the current entry by the URL standard: a path, a relative
   * path, a query-only or fragment-only target, or an absolute URL on the current origin.
   *
   * Throws a `TypeError`, before any history entry changes, when `to` resolves to another origin: a
   * network-path reference such as `//host/x` or `/\host/x`, an absolute URL on another origin, or a
   * scheme such as `javascript:`, `data:` or `blob:`. A URL with a username or password throws too.
   * The router navigates within the app only; leave the
   * site with `location.assign()` or a plain link.
   */
  navigate(to: string, opts?: NavigateOptions): void;
  /**
   * Call `listener` after every navigation and traversal; returns the unsubscribe function.
   *
   * A listener that mounts its view later (a lazy route, a view that waits for data) returns a
   * promise that settles once the view is in the document. The History and Navigation API navigators
   * wait for the promises of all listeners before they restore the scroll position of a traversal or
   * scroll to a fragment, unless another navigation has started by then. A rejected promise ends the
   * wait too, and is still reported as an unhandled rejection. Any other return value is ignored.
   */
  subscribe(listener: () => unknown): Dispose;
}

// ── Scroll restoration across the three navigators ─────────────────────────────────────────────────
// The three implementations differ on purpose:
//
//   • createNavigationApiNavigator — the platform owns it. `e.intercept()` keeps the default
//     `"after-transition"` scroll behavior: a push/replace navigation scrolls to the fragment or the
//     top, and a traversal restores the saved position. The intercept handler waits for the
//     promises subscribers returned, so "after" includes a view that mounts late. The exception is a
//     traversal to an entry whose position the navigator recorded (`createPositionRecord`), which it
//     restores itself with `scroll: 'manual'`: taking the outgoing view out of a scrolled page
//     clamps the viewport, and Chromium then saves the clamped position over the destination
//     entry's. An entry left before the navigator existed, as before a reload, has no record.
//   • createHistoryNavigator — `pushState`/`replaceState` do not touch scroll at all, and they do
//     not run the platform's fragment navigation algorithm either: the URL changes and the
//     viewport stays where the outgoing view left it. `scrollToDocumentStart()` and
//     `scrollToFragment()` below close both gaps, matching what the Navigation API path
//     gets from the platform. A target URL without a fragment scrolls to the document start
//     synchronously; a target URL with one scrolls to its target element in a microtask after the
//     subscribers ran (the host mounts the destination view synchronously inside `emit()`, the same
//     timing `createAppRouter` uses for the route transition), so the lookup sees the destination
//     view.
//     A traversal whose view mounts synchronously is left to the browser's own
//     `history.scrollRestoration` (default `'auto'`), which restores the saved position after
//     `popstate`. The browser tries once and does not expose the position, so for a view that mounts
//     late the navigator restores its own record (`createPositionRecord`) here too.
//   • createMemoryNavigator — has no DOM and no viewport (it is the in-memory/test implementation),
//     so scroll position is not a concept it can have. It must never touch `window`.
//
// `navigate(to, { scroll: 'preserve' })` turns the push/replace scroll off in both DOM navigators. A
// replace may interrupt a navigation whose own scroll is still due (a view is loading, or a
// subscriber canonicalizes the URL); preserving then means taking that scroll over, not dropping it.
//
// Pinned by `navigator.scroll.test.ts` and, in a real page, `navigator.browser.test.ts`.
function scrollToDocumentStart(): void {
  if (typeof window === 'undefined' || typeof window.scrollTo !== 'function') return;
  window.scrollTo({ behavior: 'instant', left: 0, top: 0 });
}

/**
 * The element a fragment indicates, in the platform's order (HTML "find a potential indicated
 * element"): an element whose id equals the fragment as written in the URL, then an `<a name>`
 * anchor with that name, then the same two lookups with the fragment percent-decoded. A malformed
 * escape leaves only the raw candidate.
 */
function findFragmentTarget(fragment: string): Element | null {
  const candidates = [fragment];
  try {
    const decoded = decodeURIComponent(fragment);
    if (decoded !== fragment) candidates.push(decoded);
  } catch {
    // malformed percent-escape: the platform leaves it undecoded too
  }
  for (const candidate of candidates) {
    const byId = document.getElementById(candidate);
    if (byId !== null) return byId;
    const named = Array.from(document.querySelectorAll('a[name]')).find(
      (a) => a.getAttribute('name') === candidate
    );
    if (named !== undefined) return named;
  }
  return null;
}

/**
 * The scroll half of the platform's fragment navigation for a URL that carries a fragment. An
 * indicated element is scrolled into view; the empty fragment and `top` (ASCII case-insensitive)
 * mean the document start. Any other fragment with no element is a no-op for a same-document
 * navigation, exactly as natively, but a different path is a new view, so it starts at the top.
 */
function scrollToFragment(fragment: string, sameDocument: boolean): void {
  if (typeof document === 'undefined') return;
  const target = fragment === '' ? null : findFragmentTarget(fragment);
  if (target !== null) {
    target.scrollIntoView();
    // Natively, a fragment navigation also moves the sequential-focus starting point to the target;
    // `pushState` does not, so the next Tab would continue from the activated link. Focus without
    // scrolling again.
    if ('focus' in target) focusTransiently(target as HTMLElement);
  } else if (fragment === '' || fragment.toLowerCase() === 'top' || !sameDocument) {
    scrollToDocumentStart();
  }
}

interface ScrollPosition {
  readonly left: number;
  readonly top: number;
}

/** Where each history entry was scrolled to when it was last left, for the lifetime of a navigator. */
function createPositionRecord(): {
  /** Record where entry `key` is scrolled to. Call it before the entry stops being current. */
  leave(key: string | null): void;
  /** Where entry `key` was left; `undefined` when that is unknown, or when the host has turned
   * restoration off with `history.scrollRestoration = 'manual'`. */
  recall(key: string | null): ScrollPosition | undefined;
} {
  const positions = new Map<string, ScrollPosition>();
  return {
    leave(key) {
      if (key !== null) positions.set(key, { left: window.scrollX, top: window.scrollY });
    },
    recall: (key) =>
      key === null || window.history.scrollRestoration === 'manual'
        ? undefined
        : positions.get(key),
  };
}

function scrollToPosition(position: ScrollPosition): void {
  window.scrollTo({ behavior: 'instant', ...position });
}

function isThenable(value: unknown): value is PromiseLike<unknown> {
  return typeof (value as PromiseLike<unknown> | null | undefined)?.then === 'function';
}

/** Resolves once `view` settles. A rejection ends the wait and stays an unhandled rejection, as it
 * would be if nobody waited: the promise `finally` returns rejects with it. */
function settled(view: PromiseLike<unknown>): Promise<void> {
  return new Promise((resolve) => void Promise.resolve(view).finally(resolve));
}

/** Resolves when every view of a navigation is mounted; `null` when none of them is late. */
type Mounted = Promise<unknown> | null;

function bothMounted(a: Mounted, b: Mounted): Mounted {
  return a === null || b === null ? (a ?? b) : Promise.all([a, b]);
}

/**
 * Listener set with a fan-out that survives a throwing subscriber: every listener is
 * notified, then the failure surfaces to the caller (the single error, or an `AggregateError`).
 * Iterating the live `Set` keeps unsubscribe-during-emit working. `onNotified` runs before a failure
 * surfaces, with the wait for the promises listeners returned.
 */
function createEmitter(): {
  emit(onNotified?: (mounted: Mounted) => void): void;
  subscribe(listener: () => unknown): Dispose;
} {
  const listeners = new Set<() => unknown>();
  return {
    subscribe(listener) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    emit(onNotified) {
      const errors: unknown[] = [];
      const late: PromiseLike<unknown>[] = [];
      for (const l of listeners) {
        try {
          const result = l();
          if (isThenable(result)) late.push(result);
        } catch (error) {
          errors.push(error);
        }
      }
      onNotified?.(late.length === 0 ? null : Promise.all(late.map(settled)));
      if (errors.length === 1) throw errors[0];
      if (errors.length > 1)
        throw new AggregateError(errors, 'Multiple navigator subscribers threw');
    },
  };
}

/**
 * The entries `go(delta)` moves by: `history.go()` drops a fraction and reads `NaN` and infinity as
 * 0, and its 0 reloads the document, so the navigators do nothing for 0.
 */
function wholeSteps(delta: number): number {
  return Number.isFinite(delta) ? Math.trunc(delta) : 0;
}

let keySeq = 0;
function nextKey(): string {
  keySeq += 1;
  return `${Date.now().toString(36)}${keySeq.toString(36)}`;
}

/**
 * Resolve `to` against `from` (the current entry; the root for an initial entry) with the URL
 * standard's relative-reference resolution, the same one the browser applies for the History and
 * Navigation API navigators: a query-only or fragment-only target inherits the rest of the current
 * URL, `.`/`..` segments are normalized, and a relative path replaces the base's last segment.
 * The memory navigator has no `window` to ask for an origin, so it uses the fixed placeholder one;
 * a target on another origin throws, as it does in the other two navigators.
 */
function resolveInMemory(to: string, from?: Location): URL {
  const base = from
    ? `${PLACEHOLDER_ORIGIN}${from.pathname}${from.search}`
    : `${PLACEHOLDER_ORIGIN}/`;
  return resolveSameOrigin(to, base, PLACEHOLDER_ORIGIN);
}

function toLocation(to: string, state: unknown, from?: Location): Location {
  const { pathname, search, hash } = resolveInMemory(to, from);
  return { pathname, search, hash, state, key: nextKey() };
}

/**
 * No DOM, no viewport, no scroll — see the scroll-restoration note above. Its origin is
 * `http://memory.invalid`: an absolute URL on it is accepted, and any other origin throws, from
 * `navigate()`, `createHref()` and an initial entry alike.
 */
export function createMemoryNavigator(
  initialEntries: string[] = ['/'],
  initialIndex?: number
): RouterNavigator & { _entries(): Location[]; _index(): number } {
  const entries: Location[] = initialEntries.map((e) => toLocation(e, null));
  let index = initialIndex ?? entries.length - 1;
  const { subscribe, emit } = createEmitter();

  return {
    getLocation: () => entries[index]!,
    subscribe,
    navigate(to, opts) {
      // The History API stores a structured clone, and throws for a value that has none.
      const next = toLocation(to, structuredClone(opts?.state ?? null), entries[index]);
      if (opts?.replace) {
        entries[index] = next;
      } else {
        entries.splice(index + 1, entries.length, next);
        index = entries.length - 1;
      }
      emit();
    },
    go(delta) {
      const target = Math.min(Math.max(index + wholeSteps(delta), 0), entries.length - 1);
      if (target !== index) {
        index = target;
        emit();
      }
    },
    createHref(to) {
      resolveInMemory(to, entries[index]);
      return createPath(parsePath(to));
    },
    dispose: () => {},
    _entries: () => entries,
    _index: () => index,
  };
}

/** Resolves `to` against the document's base URL, as the platform does. Throws unless the result is on
 * the window's own origin. */
function resolveInWindow(to: string): URL {
  return resolveSameOrigin(to, document.baseURI, window.location.origin);
}

function readWindowLocation(state: unknown): Location {
  return {
    pathname: window.location.pathname,
    search: window.location.search,
    hash: window.location.hash,
    state,
    key: nextKey(),
  };
}

/**
 * What the History navigator stores as `history.state`: the caller's state plus a key naming the
 * entry, since the History API gives a `popstate` listener no other way to tell which entry it
 * arrived at. `getLocation().state` is the caller's state alone.
 */
interface HistoryEntryState {
  readonly state: unknown;
  readonly statebloomEntry: string;
}

/** The current entry. One the navigator did not write (the first one, or one a fragment link added) has
 * no key, and its `history.state` is the state. */
function readHistoryEntry(): { key: string | null; state: unknown; url: string } {
  const raw: unknown = window.history.state ?? null;
  const key = (raw as Partial<HistoryEntryState> | null)?.statebloomEntry;
  const url = window.location.href;
  return typeof key === 'string'
    ? { key, state: (raw as HistoryEntryState).state, url }
    : { key: null, state: raw, url };
}

/**
 * Create a {@link RouterNavigator} over the History API: `pushState` and `replaceState` for
 * navigation and `popstate` for traversals. After a push or replace it scrolls to the document
 * start, or to the fragment's target element once subscribers have mounted the new view. A
 * traversal keeps the browser's own scroll restoration, except to a view a subscriber mounts later:
 * the navigator then restores the position itself. `navigate()` and `createHref()` throw a
 * `TypeError` for a target on another origin. `dispose()` removes its `popstate` and
 * `scroll` listeners.
 *
 * `history.state` holds an envelope around the `state` passed to `navigate()`; read the state from
 * `getLocation().state`.
 */
export function createHistoryNavigator(): RouterNavigator {
  const { subscribe, emit } = createEmitter();
  const positions = createPositionRecord();

  let entry = readHistoryEntry();
  let current = readWindowLocation(entry.state);
  // Set once the viewport scrolled for an entry other code added.
  let isForeignScroll = false;
  const readCurrent = (): void => {
    entry = readHistoryEntry();
    current = readWindowLocation(entry.state);
    isForeignScroll = false;
  };
  /** Whether other code called `pushState` or `replaceState`, which notifies nobody. An entry it added
   * may carry the key of `entry`, when it copied `history.state`. */
  const isForeign = (actual: typeof entry): boolean =>
    actual.key !== entry.key || actual.url !== entry.url;
  // A traversal away from such an entry reports only where it arrives, so its scrolling is noticed
  // while it is current.
  const onScroll = (): void => {
    isForeignScroll ||= isForeign(readHistoryEntry());
  };
  window.addEventListener('scroll', onScroll, { passive: true });

  /** The scroll the current navigation still has to do, and the views it waits for. Every navigation
   * and traversal replaces it, which cancels the one before. */
  interface DueScroll {
    mounted: Mounted;
    readonly run: () => void;
  }
  let due: DueScroll | null = null;

  /** Notify the subscribers, then run `scroll` once the views they are mounting, and those `carried`
   * was waiting for, are there. `isLeftToBrowser` skips it when no view is late. */
  const emitThenScroll = (
    scroll: () => void,
    { carried, isLeftToBrowser = false }: { carried?: DueScroll; isLeftToBrowser?: boolean } = {}
  ): void => {
    const own: DueScroll = { mounted: null, run: scroll };
    due = own;
    const finish = (): void => {
      if (due !== own) return;
      due = null;
      scroll();
    };
    // Queued before the subscribers run, so it comes before the microtasks they queue.
    queueMicrotask(() => {
      // Read here: a replace made by a subscriber runs before the outer notification has collected
      // the promises `carried` waits for.
      own.mounted = bothMounted(own.mounted, carried?.mounted ?? null);
      if (own.mounted !== null) void own.mounted.then(finish);
      else if (!isLeftToBrowser) finish();
      else if (due === own) due = null;
    });
    emit((mounted) => {
      own.mounted = mounted;
    });
  };

  const onPopState = (): void => {
    // The browser fires `popstate` before it restores the scroll position, so the viewport still
    // shows the entry being left. While a scroll is due, it does not show the entry's position yet.
    if (due === null && !isForeignScroll) positions.leave(entry.key);
    readCurrent();
    due = null;
    const position = positions.recall(entry.key);
    // A view that is mounted already is left to `history.scrollRestoration`.
    if (position === undefined) emit();
    else emitThenScroll(() => scrollToPosition(position), { isLeftToBrowser: true });
  };
  window.addEventListener('popstate', onPopState);

  return {
    getLocation: () => current,
    subscribe,
    navigate(to, opts) {
      // Resolved here, because `pushState` reads an empty target as the current URL with its fragment.
      const { href } = resolveInWindow(to);
      const { pathname: fromPathname, search: fromSearch } = window.location;
      // An entry other code added gets a key of its own, also when it copied one.
      const actual = readHistoryEntry();
      const foreign = isForeign(actual);
      const key = foreign ? null : entry.key;
      const pending = foreign ? null : due;
      const envelope = (entryKey: string, state: unknown): HistoryEntryState => ({
        statebloomEntry: entryKey,
        state,
      });
      if (opts?.replace) {
        window.history.replaceState(envelope(key ?? nextKey(), opts.state ?? null), '', href);
      } else {
        // Cloned first: a state that cannot be cloned must throw before the current entry changes.
        const next = envelope(nextKey(), structuredClone(opts?.state ?? null));
        const leftKey = key ?? nextKey();
        if (key === null) window.history.replaceState(envelope(leftKey, actual.state), '');
        if (pending === null) positions.leave(leftKey);
        window.history.pushState(next, '', href);
      }
      // Read the platform's clone back: the caller's object is not the entry's state.
      readCurrent();
      due = null;
      if (opts?.scroll === 'preserve') {
        if (opts.replace && pending !== null) emitThenScroll(pending.run, { carried: pending });
        else emit();
        return;
      }
      const fragment = window.location.hash.slice(1);
      if (fragment === '') {
        // Match the Navigation API path's push/replace default.
        scrollToDocumentStart();
        emit();
        return;
      }
      // `pushState`/`replaceState` never run the fragment navigation algorithm, so do its
      // scroll here, after `emit()` has let subscribers mount the destination view.
      const sameDocument =
        window.location.pathname === fromPathname && window.location.search === fromSearch;
      emitThenScroll(() => scrollToFragment(fragment, sameDocument));
    },
    go(delta) {
      const steps = wholeSteps(delta);
      if (steps !== 0) window.history.go(steps);
    },
    createHref(to) {
      resolveInWindow(to);
      return to;
    },
    dispose() {
      window.removeEventListener('popstate', onPopState);
      window.removeEventListener('scroll', onScroll);
    },
  };
}

function urlToLocation(url: string, state: unknown): Location {
  const u = new URL(url, window.location.origin);
  return { pathname: u.pathname, search: u.search, hash: u.hash, state, key: nextKey() };
}

/** The scroll a Navigation API navigation has to do: go to `position`, or (`undefined`) what the
 * platform does for its type. `mounted` is known once the subscribers were notified. */
interface NavigationScroll {
  mounted: Mounted;
  readonly position: ScrollPosition | undefined;
}

/** `navigation.navigate()`'s `info` for a navigation that keeps the scroll position: the `navigate`
 * listener reads it back from the event. `carried` is the scroll of the navigation it interrupts. */
interface PreserveScroll {
  readonly carried: NavigationScroll | null;
  readonly [PRESERVE_SCROLL]: true;
}
const PRESERVE_SCROLL = Symbol('statebloom.router.preserve-scroll');

function readPreserveScroll(info: unknown): PreserveScroll | null {
  const preserve = info as Partial<PreserveScroll> | null | undefined;
  return preserve?.[PRESERVE_SCROLL] === true ? (preserve as PreserveScroll) : null;
}

let hasWarnedMissingNavigation = false;

function warnMissingNavigationApi(): void {
  if (hasWarnedMissingNavigation) return;
  try {
    // The bare expression is what a bundler replaces, so a production bundle drops the warning.
    if (process.env.NODE_ENV === 'production') return;
  } catch {
    // No `process`: an unbundled page, which is development.
  }
  hasWarnedMissingNavigation = true;
  console.warn(
    '@statebloom/router: this browser has no Navigation API, so createNavigationApiNavigator() ' +
      'returned createHistoryNavigator(). It does not intercept link clicks: without a click ' +
      'handler that calls navigate(), a link loads a document.'
  );
}

/** The History navigator as {@link createNavigationApiNavigator} returns it without the API: a
 * destination `isDocumentNavigation` names still loads as a document. */
function createFallbackNavigator({
  isDocumentNavigation,
}: NavigationApiNavigatorOptions): RouterNavigator {
  warnMissingNavigationApi();
  const history = createHistoryNavigator();
  if (isDocumentNavigation === undefined) return history;
  return {
    ...history,
    navigate(to, opts) {
      resolveInWindow(to);
      if (!isDocumentNavigation(new URL(to, document.baseURI))) history.navigate(to, opts);
      else if (opts?.replace) window.location.replace(to);
      else window.location.assign(to);
    },
  };
}

/** Options of {@link createNavigationApiNavigator}. */
export interface NavigationApiNavigatorOptions {
  /**
   * A same-origin destination the app does not render: a server route such as an OIDC `start`
   * that answers with a redirect. Its navigation is left to the browser as a document load instead
   * of being intercepted into a same-document one, which would never reach the server.
   */
  readonly isDocumentNavigation?: (url: URL) => boolean;
}

/**
 * Create a {@link RouterNavigator} over the Navigation API (`window.navigation` by default). It
 * intercepts same-origin navigations, so they stay in the document. The browser scrolls after a push
 * or replace; a traversal goes back to the entry's scroll position. The navigation finishes once the
 * promises subscribers returned have settled. A reload, and a destination for which
 * `options.isDocumentNavigation` returns `true`, load as a document. `dispose()` removes its
 * `currententrychange` and `navigate` listeners.
 *
 * In a browser without the Navigation API it returns {@link createHistoryNavigator}'s navigator,
 * which intercepts no link clicks, and says so once in development. `isDocumentNavigation` then
 * applies to `navigate()`.
 */
export function createNavigationApiNavigator(
  nav: Navigation = window.navigation,
  options: NavigationApiNavigatorOptions = {}
): RouterNavigator {
  // `Navigation` is typed as always there; it is Baseline `newly`.
  if ((nav as Navigation | undefined) === undefined) return createFallbackNavigator(options);
  const { subscribe, emit } = createEmitter();

  const readCurrent = (): Location => {
    const entry = nav.currentEntry;
    const url = entry?.url ?? window.location.href;
    return urlToLocation(url, entry?.getState?.() ?? null);
  };
  let current = readCurrent();

  const positions = createPositionRecord();
  // The navigation that is about to commit: its scroll, if it has one, and what to call once the
  // subscribers were notified.
  let committing: { onNotified: () => void; scroll: NavigationScroll | null } | undefined;
  // The scroll of the committed navigation, until it is done.
  let due: NavigationScroll | null = null;

  const onCurrentEntryChange = (event: Event): void => {
    current = readCurrent();
    // `navigation.updateCurrentEntry()` changes the entry's state without a navigation.
    if ((event as NavigationCurrentEntryChangeEvent).navigationType === null) {
      emit();
      return;
    }
    const committed = committing;
    committing = undefined;
    const scroll = committed?.scroll ?? null;
    due = scroll;
    emit((mounted) => {
      if (scroll !== null) scroll.mounted = mounted;
      committed?.onNotified();
    });
  };
  nav.addEventListener('currententrychange', onCurrentEntryChange);

  // Keep same-document navigations SPA without disabling default scroll restoration.
  const onNavigate = (event: Event): void => {
    const e = event as NavigateEvent;
    // While a recorded position waits for its view, the viewport does not show it yet.
    if (due?.position === undefined) positions.leave(nav.currentEntry?.key ?? null);
    // A reload asks for a new document. `location.reload()` fires `navigate` with
    // `navigationType: 'reload'` and `canIntercept: true`; intercepting it would turn the reload into
    // a same-document navigation that loads nothing, leaving the tab on its old document.
    if (e.navigationType === 'reload') return;
    const destUrl = new URL(e.destination.url);
    if (options.isDocumentNavigation?.(destUrl)) return;
    const preserve = readPreserveScroll(e.info);
    const intercept = shouldInterceptNavigateEvent({
      canIntercept: e.canIntercept,
      // The platform scrolls a fragment navigation it handles itself, so preserving means taking it.
      hashChange: e.hashChange && preserve === null,
      destinationSameDocument: e.destination.sameDocument,
      downloadRequest: e.downloadRequest,
      formData: e.formData,
      destinationSameOrigin: destUrl.origin === window.location.origin,
    });
    committing = undefined;
    if (intercept) {
      const carried = preserve?.carried ?? null;
      const position =
        e.navigationType === 'traverse' ? positions.recall(e.destination.key) : carried?.position;
      const scroll: NavigationScroll | null =
        preserve === null || carried !== null ? { mounted: null, position } : null;
      // Subscribers run on `currententrychange`, which may come before or after the handler starts.
      const notified = new Promise<void>((resolve) => {
        committing = { onNotified: resolve, scroll };
      });
      const handler = async (): Promise<void> => {
        await notified;
        if (scroll === null) return;
        // Read here: a replace made by a subscriber runs before the outer notification has collected
        // the promises `carried` waits for.
        const mounted = (scroll.mounted = bothMounted(scroll.mounted, carried?.mounted ?? null));
        if (e.signal.aborted) return;
        // A push or replace to the top has nothing to wait for; a fragment target does.
        const isToTop = e.navigationType !== 'traverse' && destUrl.hash === '';
        if (position === undefined && mounted !== null && isToTop) e.scroll();
        await mounted;
        if (position === undefined || e.signal.aborted) return;
        scrollToPosition(position);
        if (due === scroll) due = null;
      };
      // Without a `scroll` option the platform default, "after-transition", applies.
      const isManual = scroll === null || position !== undefined;
      e.intercept({
        handler,
        // Focus stays where it is, also in a field being typed in; `createRouteTransition` moves it.
        focusReset: 'manual',
        ...(isManual && { scroll: 'manual' }),
      });
    }
  };
  nav.addEventListener('navigate', onNavigate);

  return {
    getLocation: () => current,
    subscribe,
    navigate(to, opts) {
      resolveInWindow(to);
      // Cloned here: `nav.navigate()` reports a state that cannot be cloned by rejecting the promises
      // it returns, not by throwing.
      const state: unknown = structuredClone(opts?.state ?? null);
      // The platform's own scroll is done once the transition is over.
      const isDue = due?.position !== undefined || nav.transition !== null;
      const carried = opts?.replace && isDue ? due : null;
      nav.navigate(to, {
        history: opts?.replace ? 'replace' : 'push',
        state,
        ...(opts?.scroll === 'preserve' && { info: { carried, [PRESERVE_SCROLL]: true } }),
      });
    },
    go(delta) {
      const steps = wholeSteps(delta);
      if (steps !== 0) window.history.go(steps);
    },
    createHref(to) {
      resolveInWindow(to);
      return to;
    },
    dispose() {
      nav.removeEventListener('currententrychange', onCurrentEntryChange);
      nav.removeEventListener('navigate', onNavigate);
      // A traversal that has not committed yet would otherwise wait for a notification forever.
      committing?.onNotified();
    },
  };
}
