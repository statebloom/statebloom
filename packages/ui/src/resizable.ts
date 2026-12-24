// Resizable: class strings for `@statebloom/view`'s headless `resizable.ts` (the split pane, APG
// "Window Splitter"). `resizableClass()` styles the `<sb-resizable>` host, `resizablePaneClass()`
// each `[data-resizable-pane]`, `resizableGutterClass()` the optional `[data-resizable-gutter]`
// wrapper, `resizableHandleClass()` the `[data-resizable-handle]` separator and
// `resizableStepClass()` each consumer-authored `[data-resizable-step]` button; a consumer applies
// them through `class`. Same shape as `radio-card.ts`; `resizable.ts` does not change. Design
// reasoning: packages/ui/DESIGN.md, "resizable.ts".
//
// Rules:
//   - Hooks: the element sets no custom state, so these strings select the attributes it writes
//     itself: `data-orientation` on the host, `aria-orientation` and `data-dragging` on the handle.
//     Orientation is the separator's (`vertical`, the default, means side-by-side panes).
//   - Layout: the element writes `display: flex`, the flex direction, the pane sizes and the
//     handle's `flex-grow: 0` inline, so nothing here sets them. The gutter is a grid, because a flex
//     gutter could not stretch a handle whose `flex-grow` is fixed at 0.
//   - Divider: a line drawn by the handle's own `::before` from a `border-border-control` border, the
//     colour that has 3:1 against the gutter (WCAG 1.4.11). Under the pointer the handle takes the
//     accent tint, which is too close to that colour, so the line turns `--accent-strong`. A border
//     keeps the line visible under forced colors, where a background is replaced. No element is added.
//   - Dragging: `data-dragging` widens the line (a non-colour change) and colours it
//     `--accent-strong`, `Highlight` under forced colors.
//   - Focus: the handle and the step buttons each take focus and carry a `focus-visible:` ring
//     without offset, so it stays inside the gutter's padding.
//     A pane is a Tab stop while it scrolls; its ring is inset, since the host's edge and the gutter
//     sit against it.
//   - Target size: the element already writes a 24 CSS-px `min-inline-size`/`min-block-size` on the
//     handle and step buttons; the `target-size.ts` floor is repeated as a class so it holds even
//     for an override that drops the inline style.
//   - Block size: stacked panes (`orientation="horizontal"`) size from the host's height, so the
//     host gets `h-64` in that orientation only; side-by-side panes size from its width.
import { cn } from './cn.js';
import { TARGET_SIZE_MIN_CLASS } from './target-size.js';

/** Options for `resizableClass()`. */
export interface ResizableClassOptions {
  /**
   * Escape-hatch extra classes on the `<sb-resizable>` host: the override contract (§2/§9). Merged
   * last through `cn`. Once `@statebloom/ui/merge` is loaded, a conflicting consumer utility
   * deterministically wins.
   */
  readonly class?: string;
}

/** Options for `resizablePaneClass()`. */
export interface ResizablePaneClassOptions {
  /**
   * Escape-hatch extra classes on each `[data-resizable-pane]`: the override contract (§2/§9).
   * Merged last through `cn`. Once `@statebloom/ui/merge` is loaded, a conflicting consumer utility
   * deterministically wins.
   */
  readonly class?: string;
}

/** Options for `resizableGutterClass()`. */
export interface ResizableGutterClassOptions {
  /**
   * Escape-hatch extra classes on the `[data-resizable-gutter]` wrapper: the override contract
   * (§2/§9). Merged last through `cn`. Once `@statebloom/ui/merge` is loaded, a conflicting consumer
   * utility deterministically wins.
   */
  readonly class?: string;
}

/** Options for `resizableHandleClass()`. */
export interface ResizableHandleClassOptions {
  /**
   * Escape-hatch extra classes on the `[data-resizable-handle]` separator: the override contract
   * (§2/§9). Merged last through `cn`. Once `@statebloom/ui/merge` is loaded, a conflicting consumer
   * utility deterministically wins.
   */
  readonly class?: string;
}

/** Options for `resizableStepClass()`. */
export interface ResizableStepClassOptions {
  /**
   * Escape-hatch extra classes on each `[data-resizable-step]` button: the override contract
   * (§2/§9). Merged last through `cn`. Once `@statebloom/ui/merge` is loaded, a conflicting consumer
   * utility deterministically wins.
   */
  readonly class?: string;
}

/**
 * Classes for the `<sb-resizable>` host: a bordered, rounded surface. Stacked panes
 * (`orientation="horizontal"`) get a fixed `h-64` because their sizes are percentages of the host's
 * height; override it through `class`.
 */
export function resizableClass(options: ResizableClassOptions = {}): string {
  return cn(
    'w-full min-w-0 min-h-40 rounded-surface border border-border bg-surface text-app-fg data-[orientation=horizontal]:h-64',
    options.class
  );
}

/**
 * Classes for each `[data-resizable-pane]`: body padding, and a scroll container so content that
 * does not fit the pane's current size stays reachable rather than clipped or overflowing the host.
 * The element makes a pane a Tab stop while it scrolls, so it carries a focus ring.
 */
export function resizablePaneClass(options: ResizablePaneClassOptions = {}): string {
  return cn(
    'min-h-0 min-w-0 overflow-auto p-4 text-sm text-app-fg focus-visible:outline-hidden focus-visible:ring-focus focus-visible:ring-inset focus-visible:ring-focus-ring',
    options.class
  );
}

/**
 * Classes for the optional `[data-resizable-gutter]` wrapper around the handle and the step
 * buttons: a muted strip across the split, the handle filling its length and the buttons after it.
 * It reads the orientation from its parent host's `data-orientation`.
 */
export function resizableGutterClass(options: ResizableGutterClassOptions = {}): string {
  return cn(
    'grid shrink-0 grid-rows-[minmax(0,1fr)_auto_auto] justify-items-center gap-1 bg-surface-muted p-1 [[data-orientation=horizontal]>&]:grid-cols-[minmax(0,1fr)_auto_auto] [[data-orientation=horizontal]>&]:grid-rows-none [[data-orientation=horizontal]>&]:items-center [[data-orientation=horizontal]>&]:justify-items-stretch',
    options.class
  );
}

/**
 * Classes for the `[data-resizable-handle]` separator: a 24 CSS-px strip with a centred line drawn
 * by its own `::before`. Purely visual: it only selects off the `aria-orientation` and
 * `data-dragging` attributes `resizable.ts` writes and adds no attribute, no listener, no element.
 * See this file's header for the forced-colors, dragging and focus decisions.
 *
 * ```ts
 * html`<sb-resizable class=${resizableClass()} aria-label="Sidebar and content" value="30">
 *   <div data-resizable-pane class=${resizablePaneClass()}>Sidebar</div>
 *   <div data-resizable-gutter class=${resizableGutterClass()}>
 *     <div data-resizable-handle class=${resizableHandleClass()}></div>
 *     <button type="button" data-resizable-step="decrease" aria-label="Narrow the sidebar"
 *       class=${resizableStepClass()}>−</button>
 *     <button type="button" data-resizable-step="increase" aria-label="Widen the sidebar"
 *       class=${resizableStepClass()}>+</button>
 *   </div>
 *   <div data-resizable-pane class=${resizablePaneClass()}>Content</div>
 * </sb-resizable>`
 * ```
 */
export function resizableHandleClass(options: ResizableHandleClassOptions = {}): string {
  return cn(
    `relative shrink-0 ${TARGET_SIZE_MIN_CLASS} touch-none rounded-control transition-colors duration-fast ease-standard hover:bg-accent-soft focus-visible:outline-hidden focus-visible:ring-focus focus-visible:ring-focus-ring data-[dragging]:bg-accent-soft before:pointer-events-none before:absolute before:border-border-control before:content-[''] hover:before:border-[color:var(--accent-strong)] data-[dragging]:before:border-[color:var(--accent-strong)] forced-colors:data-[dragging]:before:[border-color:Highlight] aria-[orientation=vertical]:w-6 aria-[orientation=vertical]:self-stretch aria-[orientation=vertical]:before:inset-x-0 aria-[orientation=vertical]:before:inset-y-1 aria-[orientation=vertical]:before:mx-auto aria-[orientation=vertical]:before:w-0 aria-[orientation=vertical]:before:border-s-2 aria-[orientation=vertical]:data-[dragging]:before:border-s-4 aria-[orientation=horizontal]:h-6 aria-[orientation=horizontal]:self-stretch aria-[orientation=horizontal]:before:inset-x-1 aria-[orientation=horizontal]:before:inset-y-0 aria-[orientation=horizontal]:before:my-auto aria-[orientation=horizontal]:before:h-0 aria-[orientation=horizontal]:before:border-t-2 aria-[orientation=horizontal]:data-[dragging]:before:border-t-4`,
    options.class
  );
}

/**
 * Classes for a consumer-authored `<button data-resizable-step>`: a small square bordered button.
 * The buttons `resizable.ts` generates when the consumer authors none have no class passthrough and
 * keep the user agent's button look; author them to style them. At `min` or `max` the element writes
 * `aria-disabled="true"`, which mutes the button.
 */
export function resizableStepClass(options: ResizableStepClassOptions = {}): string {
  return cn(
    `inline-flex size-6 ${TARGET_SIZE_MIN_CLASS} shrink-0 cursor-pointer items-center justify-center rounded-control border border-border-control bg-surface p-0 font-[inherit] text-sm leading-none text-app-fg transition-colors duration-fast ease-standard hover:bg-accent-soft hover:text-accent-soft-text active:translate-y-px active:bg-accent-soft active:text-accent-soft-text focus-visible:outline-hidden focus-visible:ring-focus focus-visible:ring-focus-ring aria-disabled:cursor-not-allowed aria-disabled:text-text-muted aria-disabled:hover:bg-surface aria-disabled:hover:text-text-muted aria-disabled:active:translate-y-0 aria-disabled:active:bg-surface aria-disabled:active:text-text-muted forced-colors:aria-disabled:[color:GrayText]`,
    options.class
  );
}
