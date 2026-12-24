// Shared active-index/keyboard-nav bookkeeping for the filterable, keyboard-navigable lists. The two
// pieces of logic those lists share live here; everything else (ARIA pattern, open/close state,
// grouping, shortcut display, filtering) differs per list and stays in each one.
//
// A small helper with no external imports, not a UI primitive (no element, no `configuration`
// surface); `combobox.ts`, `command-element.ts` and `select.ts` use it. It is not internal:
// `@statebloom/view/overlays` exports both functions, so treat their signatures as published API.

/** How long the match count of the combobox and the command palette waits after the last keystroke
 * before it is spoken: typing `berlin` is one announcement and not six, and the letters a screen
 * reader echoes do not talk over it. */
export const RESULTS_ANNOUNCE_DELAY_MS = 400;

/**
 * Move `current` by a signed `delta` (`+1`/`-1` for ArrowDown/ArrowUp), clamped to the valid
 * `[0, count - 1]` index range for a list of `count` items. A positive delta clamps against the upper
 * bound (`count - 1`), a negative delta clamps against the lower bound (`0`).
 */
export function clampedStep(current: number, delta: number, count: number): number {
  if (delta > 0) return Math.min(current + delta, count - 1);
  return Math.max(current + delta, 0);
}

/**
 * Scroll the active/highlighted element into view, guarding against `scrollIntoView` being undefined
 * (jsdom leaves it unimplemented, which would otherwise throw in unit tests). Each call site resolves
 * its own active element; only the guard-and-call is shared.
 */
export function scrollActiveIntoView(el: Element | null): void {
  if (el && typeof el.scrollIntoView === 'function') {
    el.scrollIntoView({ block: 'nearest' });
  }
}
