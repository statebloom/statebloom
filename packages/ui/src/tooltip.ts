// Tooltip: class strings for `@statebloom/view`'s headless `overlays/tooltip-element.ts`
// (`<sb-tooltip>`). The element renders nothing: the `[data-tooltip-trigger]` and the
// `[data-tooltip-content]` bubble are markup the consumer writes. The trigger is the consumer's own
// control (a `button()` or `buttonClass()` button, usually icon-only) and already has its look, so
// the one function here is `tooltipContentClass()` for the bubble. Same shape as `radio-card.ts`;
// the element does not change. Design reasoning: packages/ui/DESIGN.md, "tooltip.ts".
//
// Rules:
//   - Contrast: the bubble inverts the page colours (`app-fg` behind `app-bg` text), so its text has
//     the contrast of the page's own body text in every theme, and the bubble stands apart from both
//     light and dark pages without a shadow.
//   - Forced colors: the background and text become system colours, so the bubble would lose its
//     edge. Its border is `border-transparent`, invisible otherwise and drawn in the forced text
//     colour under forced colors.
//   - No state selector: the element hides the bubble while closed (`hidden` and the Popover API),
//     and no `display` utility is set, because it would override both. `m-0` matches the margin the
//     anchor positioning writes.
//   - Motion: none. The bubble appears and disappears at once.
//   - It keeps pointer events: SC 1.4.13 asks that the pointer can move onto the bubble, and the
//     element keeps it open while the pointer is over it.
import { cn } from './cn.js';

/** Options for `tooltipContentClass()`. */
export interface TooltipContentClassOptions {
  /**
   * Escape-hatch extra classes on the `[data-tooltip-content]` bubble: the override contract
   * (§2/§9). Merged last through `cn`. Once `@statebloom/ui/merge` is loaded, a conflicting consumer
   * utility deterministically wins.
   */
  readonly class?: string;
}

/**
 * Classes for the `[data-tooltip-content]` bubble: small text in the page's inverted colours, at most
 * `max-w-xs` wide. Purely visual: it adds no attribute, listener or element. The element gives the
 * bubble `role="tooltip"` and points the trigger's `aria-describedby` at it, so an icon-only trigger
 * still needs its own `aria-label`.
 *
 * ```ts
 * html`<sb-tooltip>
 *   <button type="button" data-tooltip-trigger aria-label="Download" class=${buttonClass({ variant: 'outline', size: 'sm' })}>
 *     ${icon('Download', { size: 'sm' })}
 *   </button>
 *   <div data-tooltip-content class=${tooltipContentClass()}>Download as CSV</div>
 * </sb-tooltip>`
 * ```
 */
export function tooltipContentClass(options: TooltipContentClassOptions = {}): string {
  return cn(
    'sb:m-0 sb:max-w-xs sb:rounded-[calc(var(--sb-radius-md)-4px)] sb:border sb:border-transparent sb:bg-app-fg sb:px-2 sb:py-1 sb:text-start sb:text-xs sb:font-medium sb:text-app-bg',
    options.class
  );
}
