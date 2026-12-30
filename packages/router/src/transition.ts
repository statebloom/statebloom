// Route-transition accessibility contract: on each navigation, move focus into the new view, speak
// the change through the shared `announce()` live region, and write `document.title` (WCAG SC 2.4.3,
// SC 4.1.3, SC 2.4.2). The consumer contract is in packages/router/README.md, "Route-transition
// accessibility contract"; the rationale is in packages/router/DESIGN.md.
//
// Rules a maintainer must not break:
//   - Host-invoked. The host calls `createRouteTransition(...).apply(location, meta)` once per
//     navigation. This module never subscribes to a navigator itself.
//   - Timing (the host's responsibility). `apply()` reads the DOM at the moment of the call and
//     focuses synchronously; the host calls it after the next view has mounted.
//   - One spoken channel per navigation. `speak: 'auto'` announces only when the focus move does not
//     already convey the announcement; focus and live region never both speak the same text.
//   - What counts as a navigation. `apply()` dedupes on `pathname` by default: a hash-only change, a
//     query-only change (filters and sorting bound to the URL) and a repeated identical URL are
//     no-ops. `searchIsNavigation: true` adds `search` to the identity. `Location.key` never
//     participates: `navigator.ts`'s `nextKey()` mints a fresh key even for an identical URL.
//   - The first apply is not a navigation. It sets the dedupe baseline and writes only
//     `document.title` (`outcome.skipped === 'initial'`).
//   - SSR / no-document safety, as in `announcer.ts`: with no `document`, `apply()` still tracks its
//     baseline and returns a no-op outcome rather than throwing.
import { announce } from '@statebloom/view';
import { focusTransiently } from './transient-focus.js';

/**
 * The URL identity a transition dedupes on. Structurally a subset of {@link Location}, so a
 * host can pass its navigator's location straight through, but deliberately not `Location` itself:
 * `key` and `state` are irrelevant here, and `key` in particular must never participate (see the
 * module header).
 */
export interface RouteTransitionLocation {
  readonly hash?: string;
  readonly pathname: string;
  readonly search?: string;
}

/**
 * Where focus should land after a route change.
 *
 * - `'default'` — the container's heading (see `headingSelector`), falling back to the container.
 * - `'container'` — the container itself, never its heading.
 * - `'none'` — opt out of the focus move entirely. The announcement then always fires under
 *   `speak: 'auto'`, so the navigation is still perceivable.
 * - an `HTMLElement`, or a function resolving one at apply time (a focus redirect). A resolver that
 *   returns `null`/`undefined` falls back to `'default'`, so a route may redirect conditionally
 *   without reimplementing the default lookup.
 */
export type RouteFocusTarget =
  | 'container'
  | 'default'
  | 'none'
  | HTMLElement
  | (() => HTMLElement | null | undefined);

/** Whether the route change is spoken into the live region. See "One spoken channel" in the header. */
export type RouteTransitionSpeak = 'always' | 'auto' | 'never';

/**
 * What this particular route change means — resolved by the host from its own route metadata and
 * passed in per navigation. The package holds no route-title table and reads nothing off
 * `RouteObject`: a title is a string in the consumer's language (and often in the consumer's
 * *data* — a project's name), so where it comes from is the host's business.
 */
export interface RouteTransitionMeta {
  /** Live-region text. Defaults to {@link RouteTransitionMeta.title}; no title and no announcement
   * means nothing is announced. */
  announcement?: string;
  focus?: RouteFocusTarget;
  speak?: RouteTransitionSpeak;
  /** The new `document.title`. Omitted → the title is left exactly as it was. */
  title?: string;
}

/** Options of {@link createRouteTransition}. */
export interface RouteTransitionOptions {
  /** The region the default focus target is looked up inside — the host's main landmark. Called on
   * every `apply()` (never cached), so a host whose main region is re-created per route is fine. */
  getContainer: () => HTMLElement | null | undefined;
  /** Selector for the default focus target within the container. Default `'h1'`. */
  headingSelector?: string;
  /** Treat a change of `search` on the same `pathname` as a navigation (focus, title and
   * announcement). Default `false`: a query-only change is a state change on the current page, such
   * as a filter bound to the URL, and must not take focus away from the control being used. */
  searchIsNavigation?: boolean;
}

/** Exactly what one `apply()` did — the assertable surface for a host's own tests. */
export interface RouteTransitionOutcome {
  /** The text written to the polite live region, or `null` if nothing was announced. */
  announced: string | null;
  /** The element focused, or `null` if no focus move happened. */
  focused: HTMLElement | null;
  /** Why this call was a no-op, or `null` if it was treated as a real navigation. */
  skipped: 'hash-only' | 'initial' | 'same-url' | 'search-only' | null;
  /** The value written to `document.title`, or `null` if the title was left alone. */
  titled: string | null;
}

/**
 * What {@link createRouteTransition} returns: `apply()` moves focus, announces the change and sets
 * the title for one navigation, and `reset()` forgets the last URL.
 */
export interface RouteTransitionController {
  /** Apply the route-change contract for `location`. Idempotent for a repeated URL. */
  apply(location: RouteTransitionLocation, meta?: RouteTransitionMeta): RouteTransitionOutcome;
  /** Drop the dedupe baseline, so the next `apply()` is an `'initial'` one again. For tests and for
   * a host that tears its router loop down and rebuilds it. */
  reset(): void;
}

function normalize(text: string): string {
  return text.replaceAll(/\s+/g, ' ').trim().toLowerCase();
}

const NO_OP: RouteTransitionOutcome = {
  announced: null,
  focused: null,
  skipped: null,
  titled: null,
};

/**
 * Build a route-transition controller: the framework default for what a same-document navigation
 * *means* to a keyboard or screen-reader user (focus, announcement, title).
 *
 * The host calls {@link RouteTransitionController.apply} once per navigation, from its own router
 * loop, after the next view has mounted — see "Timing" in this module's header. Nothing here
 * subscribes to a navigator; composition stays with the host by design.
 */
export function createRouteTransition(options: RouteTransitionOptions): RouteTransitionController {
  const headingSelector = options.headingSelector ?? 'h1';
  const searchIsNavigation = options.searchIsNavigation ?? false;
  let lastUrlKey: string | null = null;
  let lastSearch = '';
  let lastHash = '';
  // The transient-`tabindex` undo for the element focused by the previous apply, kept so a target
  // that is focused-then-detached (a view unmounting) still gets its attribute cleaned up, and so a
  // rapid second navigation never leaves a stale injected attribute behind.
  let undoLastFocusTarget: (() => void) | null = null;

  function focusTarget(el: HTMLElement): void {
    undoLastFocusTarget?.();
    undoLastFocusTarget = focusTransiently(el);
  }

  function resolveFocusTarget(target: RouteFocusTarget | undefined): HTMLElement | null {
    if (target === 'none') return null;
    const container = options.getContainer() ?? null;
    if (typeof target === 'function') {
      const resolved = target();
      if (resolved) return resolved;
      // A resolver that declines falls through to the default lookup, so a route can redirect focus
      // without reimplementing the mechanism.
    } else if (target && target !== 'default' && target !== 'container') {
      return target;
    }
    if (!container) return null;
    if (target === 'container') return container;
    return container.querySelector<HTMLElement>(headingSelector) ?? container;
  }

  function shouldSpeak(
    speak: RouteTransitionSpeak,
    message: string,
    focused: HTMLElement | null
  ): boolean {
    if (message === '') return false;
    if (speak === 'never') return false;
    if (speak === 'always') return true;
    // 'auto': the focus move is the primary channel only when it can carry the route's identity
    // itself, which means the focused element must be a heading. The `textContent` comparison is
    // gated on `matches(headingSelector)`: when focus falls back to the container (a view with no
    // heading), its `textContent` is the entire view's text, which often contains the route name
    // somewhere unrelated, and suppressing on that would silence the announcement for exactly the
    // case that needs it most, since focusing a bare container announces nothing useful. Checked
    // before reading text, so an explicit element or a resolver that returns a real heading still
    // gets the suppression, and one that returns a non-heading still gets announced.
    if (!focused) return true;
    if (!focused.matches(headingSelector)) return true;
    return !normalize(focused.textContent ?? '').includes(normalize(message));
  }

  return {
    apply(location, meta) {
      const search = location.search ?? '';
      const urlKey = searchIsNavigation ? `${location.pathname}${search}` : location.pathname;
      const hash = location.hash ?? '';
      const previous = lastUrlKey;
      const previousSearch = lastSearch;
      const previousHash = lastHash;
      lastUrlKey = urlKey;
      lastSearch = search;
      lastHash = hash;

      if (previous === urlKey) {
        // Not a navigation. The same identity means a query-only change (when search is not part of
        // it), a hash-only in-page jump (the platform's job) or a re-evaluation of the URL the user
        // is already on.
        const skipped =
          previousSearch !== search
            ? 'search-only'
            : previousHash === hash
              ? 'same-url'
              : 'hash-only';
        return { ...NO_OP, skipped };
      }

      const initial = previous === null;
      const hasDocument = typeof document !== 'undefined';
      const titled = meta?.title !== undefined && hasDocument ? meta.title : null;
      if (titled !== null) document.title = titled;

      // A page load is not a route change — title only. See the module header.
      if (initial || !hasDocument) return { ...NO_OP, skipped: initial ? 'initial' : null, titled };

      const focused = resolveFocusTarget(meta?.focus);
      if (focused) focusTarget(focused);

      const message = meta?.announcement ?? meta?.title ?? '';
      const speaking = shouldSpeak(meta?.speak ?? 'auto', message, focused);
      if (speaking) announce(message, { politeness: 'polite' });

      return { announced: speaking ? message : null, focused, skipped: null, titled };
    },
    reset() {
      undoLastFocusTarget?.();
      undoLastFocusTarget = null;
      lastUrlKey = null;
      lastSearch = '';
      lastHash = '';
    },
  };
}
