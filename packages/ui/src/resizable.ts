// Resizable: class strings for `@statebloom/view`'s headless `resizable.ts` (the split pane, APG
// "Window Splitter"). `resizableClass()` styles the `<sb-resizable>` host, `resizablePaneClass()`
// each `[data-resizable-pane]`, `resizableGutterClass()` the optional `[data-resizable-gutter]`
// wrapper, `resizableHandleClass()` the `[data-resizable-handle]` separator and
// `resizableStepClass()` each consumer-authored `[data-resizable-step]` button; a consumer applies
// them through `class`. Same shape as `radio-card.ts`; `resizable.ts` does not change. Design
// reasoning: packages/ui/DESIGN.md, "resizable.ts".
//
// Rules:
//   - Hooks: `:state(horizontal)` on the host, and the attributes the element writes:
//     `data-orientation` and `data-dragging` on the handle, `data-disabled` on a step button at its
//     bound. Orientation is the separator's (`vertical`, the default, means side-by-side panes).
//   - Layout: the element writes `display: flex`, the flex direction, the pane sizes and the
//     handle's `flex-grow: 0` inline, so nothing here sets them. The gutter is a grid, because a flex
//     gutter could not stretch a handle whose `flex-grow` is fixed at 0.
//   - Divider: a line drawn by the handle's own `::before` from a `border-border-control` border, the
//     colour that has 3:1 against the gutter (WCAG 1.4.11). Under the pointer the handle takes the
//     accent tint, which is too close to that colour, so the line turns `--sb-accent-strong`. A border
//     keeps the line visible under forced colors, where a background is replaced. No element is added.
//   - Dragging: `data-dragging` widens the line (a non-colour change) and colours it
//     `--sb-accent-strong`, `Highlight` under forced colors.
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
    'sb:w-full sb:min-w-0 sb:min-h-40 sb:rounded-surface sb:border sb:border-border sb:bg-surface sb:text-app-fg sb:state-horizontal:h-64',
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
    'sb:min-h-0 sb:min-w-0 sb:overflow-auto sb:p-4 sb:text-sm sb:text-app-fg sb:focus-visible:outline-hidden sb:focus-visible:ring-focus sb:focus-visible:ring-inset sb:focus-visible:ring-focus-ring',
    options.class
  );
}

/**
 * Classes for the optional `[data-resizable-gutter]` wrapper around the handle and the step
 * buttons: a muted strip across the split, the handle filling its length and the buttons after it.
 * It reads the orientation from its parent host's `:state(horizontal)`.
 */
export function resizableGutterClass(options: ResizableGutterClassOptions = {}): string {
  return cn(
    'sb:grid sb:shrink-0 sb:grid-rows-[minmax(0,1fr)_auto_auto] sb:justify-items-center sb:gap-1 sb:bg-surface-muted sb:p-1 sb:[:state(horizontal)>&]:grid-cols-[minmax(0,1fr)_auto_auto] sb:[:state(horizontal)>&]:grid-rows-none sb:[:state(horizontal)>&]:items-center sb:[:state(horizontal)>&]:justify-items-stretch',
    options.class
  );
}

/**
 * Classes for the `[data-resizable-handle]` separator: a 24 CSS-px strip with a centred line drawn
 * by its own `::before`. Purely visual: it only selects off the `data-orientation` and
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
    `sb:relative sb:shrink-0 ${TARGET_SIZE_MIN_CLASS} sb:touch-none sb:rounded-control sb:transition-colors sb:duration-fast sb:ease-standard sb:hover:bg-accent-soft sb:focus-visible:outline-hidden sb:focus-visible:ring-focus sb:focus-visible:ring-focus-ring sb:data-[dragging]:bg-accent-soft sb:before:pointer-events-none sb:before:absolute sb:before:border-border-control sb:before:content-[''] sb:hover:before:border-[color:var(--sb-accent-strong)] sb:data-[dragging]:before:border-[color:var(--sb-accent-strong)] sb:forced-colors:data-[dragging]:before:[border-color:Highlight] sb:data-[orientation=vertical]:w-6 sb:data-[orientation=vertical]:self-stretch sb:data-[orientation=vertical]:before:inset-x-0 sb:data-[orientation=vertical]:before:inset-y-1 sb:data-[orientation=vertical]:before:mx-auto sb:data-[orientation=vertical]:before:w-0 sb:data-[orientation=vertical]:before:border-s-2 sb:data-[orientation=vertical]:data-[dragging]:before:border-s-4 sb:data-[orientation=horizontal]:h-6 sb:data-[orientation=horizontal]:self-stretch sb:data-[orientation=horizontal]:before:inset-x-1 sb:data-[orientation=horizontal]:before:inset-y-0 sb:data-[orientation=horizontal]:before:my-auto sb:data-[orientation=horizontal]:before:h-0 sb:data-[orientation=horizontal]:before:border-t-2 sb:data-[orientation=horizontal]:data-[dragging]:before:border-t-4`,
    options.class
  );
}

/**
 * Classes for a consumer-authored `<button type="button" data-resizable-step>`: a small square bordered button.
 * The buttons `resizable.ts` generates when the consumer authors none have no class passthrough and
 * keep the user agent's button look; author them to style them. At `min` or `max` the element writes
 * `data-disabled`, which mutes the button.
 */
export function resizableStepClass(options: ResizableStepClassOptions = {}): string {
  return cn(
    `sb:inline-flex sb:size-6 ${TARGET_SIZE_MIN_CLASS} sb:shrink-0 sb:cursor-pointer sb:items-center sb:justify-center sb:rounded-control sb:border sb:border-border-control sb:bg-surface sb:p-0 sb:font-[family-name:inherit] sb:text-sm sb:leading-none sb:text-app-fg sb:transition-colors sb:duration-fast sb:ease-standard sb:hover:bg-accent-soft sb:hover:text-accent-soft-text sb:active:translate-y-px sb:active:bg-accent-soft sb:active:text-accent-soft-text sb:focus-visible:outline-hidden sb:focus-visible:ring-focus sb:focus-visible:ring-focus-ring sb:data-[disabled]:cursor-not-allowed sb:data-[disabled]:text-text-muted sb:data-[disabled]:hover:bg-surface sb:data-[disabled]:hover:text-text-muted sb:data-[disabled]:active:translate-y-0 sb:data-[disabled]:active:bg-surface sb:data-[disabled]:active:text-text-muted sb:forced-colors:data-[disabled]:[color:GrayText]`,
    options.class
  );
}
