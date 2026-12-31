// `createDebouncedCallback()`: a debounce primitive for keystroke-driven filter/search inputs
// (`ComboboxElement`, `CommandPaletteElement`, the workspace-dashboard/portfolio project search),
// which would otherwise re-filter/re-render on every keystroke. See
// `guides/runtime-authoring-contract.md` §1 for how the wall-clock delay this
// introduces relates to the two in-process clocks (signals/render) that doc names.
//
// Debounce, not throttle: a search-as-you-type box should act once after the user pauses typing,
// not at a fixed cadence regardless of pauses. Throttling a search box would fire mid-word for a
// fast typist and still lag a slow one. Every call site has the "wait for a pause, then act once
// with the latest value" shape, so this primitive implements only debounce.
//
// Plain-callback shaped, not signal-shaped: the call sites (`onSearchChange` etc.) are plain
// callback props invoked imperatively from a DOM event handler, not signals read reactively, so a
// signal-based primitive (`createDebouncedSignal`) would add a read/subscribe step none of them
// needs. `createDebouncedCallback` has `createAbortHandle`'s shape instead: a plain closure-based
// factory returning a small object with the two operations each site needs.

/** A typical debounce window for a search-as-you-type input: long enough to collapse a fast
 * typist's per-character keystrokes into one settled call, short enough that the delay itself is
 * imperceptible as lag once the user pauses. Sits mid-range of the common 150-400ms UX window. */
export const DEFAULT_DEBOUNCE_MS = 250;

/** A debounced wrapper around a single-argument callback; see {@link createDebouncedCallback}. */
export interface DebouncedCallback<T> {
  /**
   * Schedules `fn(value)` to run after the debounce delay, cancelling any invocation already
   * pending (the same idiom as `createAbortHandle`'s `renew()`): a burst of calls collapses to
   * exactly one invocation, with the `value` passed to the last call in the burst.
   */
  call(value: T): void;
  /**
   * Cancels a pending invocation without calling it (no-op if nothing is pending). Call from a
   * `mount*` function's returned `Dispose` (cancel-on-teardown) so a stale timer cannot fire
   * after the controller, and the `navigator`/DOM it closes over, is gone.
   */
  cancel(): void;
}

/**
 * Creates a {@link DebouncedCallback}: calling it repeatedly in quick succession runs `fn` only
 * once, `delayMs` after the last call, with that last call's argument. Defaults to
 * {@link DEFAULT_DEBOUNCE_MS} when `delayMs` is omitted.
 */
export function createDebouncedCallback<T>(
  fn: (value: T) => void,
  delayMs: number = DEFAULT_DEBOUNCE_MS
): DebouncedCallback<T> {
  let timer: ReturnType<typeof setTimeout> | null = null;

  return {
    call(value: T): void {
      if (timer !== null) clearTimeout(timer);
      timer = setTimeout(() => {
        timer = null;
        fn(value);
      }, delayMs);
    },
    cancel(): void {
      if (timer !== null) {
        clearTimeout(timer);
        timer = null;
      }
    },
  };
}
