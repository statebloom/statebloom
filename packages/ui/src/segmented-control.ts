// Segmented Control: class strings for `@statebloom/view`'s headless `toggle-group.ts`, whose
// A `<sb-toggle-group>` without `multiple` (one pressed toggle, deselectable) already is segmented-control behaviour.
// `segmentedControlClass()` styles the Root track and `segmentedItemClass()` each `<sb-toggle>`; a
// consumer applies them through `class`. Same shape as `radio-card.ts`; `toggle-group.ts` does not
// change. Design reasoning: packages/ui/DESIGN.md, "segmented-control.ts".
//
// Rules:
//   - Select `state-on:`, never `state-checked:`: `ToggleElement` exposes `:state(on)` and
//     `aria-pressed`. There is no `state-off`. The `state-*` variants are declared in
//     packages/ui/variants.css; without that import these strings compile to nothing.
//   - Structure / focus: `<sb-toggle>` is the one interactive element and is the segment itself;
//     `focus-visible:` applies to it directly.
//   - Palette: `tabs.ts`'s track/pill pair (`--sb-surface-muted` track, `--sb-surface` pill), not
//     `radio-card.ts`'s colours.
//   - Selected: a 1px line of `border-control` inside the edge of the pill, at least 3:1 against the pill and
//     the track in every theme, and `state-on:font-semibold`. The line is an inset shadow: it moves nothing,
//     and the focus ring, an outer shadow, leaves it there. Forced colors take shadows away, so there it is
//     `forced-colors:state-on:border-2` with `[border-color:Highlight]`.
//   - Motion: `sliding-selection` (variants.css) draws the fill and the line as one pill that slides to the
//     pressed segment; the segment draws them itself only where there is no pill (`segment-static:`).
//   - Disabled: `state-disabled:text-text-muted` (never opacity) plus
//     `forced-colors:state-disabled:line-through`. Both are required.
//   - Fixed height and reflow: no `h-*`. The Root uses `flex-wrap` and items omit
//     `whitespace-nowrap`, so nothing overflows at 320px.
//   - No `border-accent`: no `--color-accent` token exists.
import { cn } from './cn.js';
import { TARGET_SIZE_MIN_BLOCK_CLASS } from './target-size.js';
import { TRANSITION_IN_USE_CLASS } from './transition.js';

/** Options for `segmentedControl()`. */
export interface SegmentedControlClassOptions {
  /**
   * Escape-hatch extra classes on the group's track wrapper: the override contract (§2/§9). Merged
   * last through `cn`. Once `@statebloom/ui/merge` is loaded, a conflicting consumer utility
   * deterministically wins.
   */
  readonly class?: string;
}

/** Options for one `segmentedItem()`. */
export interface SegmentedItemClassOptions {
  /**
   * Escape-hatch extra classes on each segment: the override contract (§2/§9). Merged last through
   * `cn`. Once `@statebloom/ui/merge` is loaded, a conflicting consumer utility deterministically
   * wins.
   */
  readonly class?: string;
}

/**
 * Track/layout classes for the `<sb-toggle-group>` Root when its children use
 * {@link segmentedItemClass}. A muted, padded, rounded strip that wraps rather than overflows or
 * clips at narrow widths (SC 1.4.10); see this file's header on fixed height and reflow.
 */
export function segmentedControlClass(options: SegmentedControlClassOptions = {}): string {
  return cn(
    'sb:sliding-selection sb:inline-flex sb:flex-wrap sb:items-center sb:gap-1 sb:rounded-control sb:border sb:border-border sb:bg-surface-muted sb:p-1',
    options.class
  );
}

/**
 * Segment-look classes for a single `<sb-toggle>` inside a segmented-control Root. Purely visual:
 * it only selects off `toggle-group.ts`'s `:state(on)`/`:state(disabled)` custom states and adds no
 * attribute, no listener, no focusable element. See this file's header for why the primitive needs
 * no change and for the forced-colors/disabled/reflow decisions.
 *
 * ```ts
 * html`<sb-toggle-group class=${segmentedControlClass()} value="day">
 *   <sb-toggle class=${segmentedItemClass()} value="day">Day</sb-toggle>
 *   <sb-toggle class=${segmentedItemClass()} value="week">Week</sb-toggle>
 * </sb-toggle-group>`
 * ```
 */
export function segmentedItemClass(options: SegmentedItemClassOptions = {}): string {
  return cn(
    `sb:inline-flex ${TARGET_SIZE_MIN_BLOCK_CLASS} sb:cursor-pointer sb:items-center sb:justify-center sb:gap-1 sb:rounded-[calc(var(--sb-radius-md)-4px)] sb:px-3 sb:py-1.5 sb:text-sm sb:text-app-fg ${TRANSITION_IN_USE_CLASS} sb:focus-visible:outline-hidden sb:focus-visible:ring-focus sb:focus-visible:ring-focus-ring sb:focus-visible:ring-offset-2 sb:focus-visible:ring-offset-surface sb:state-on:segment-static:bg-surface sb:state-on:font-semibold sb:state-on:segment-static:inset-ring sb:state-on:segment-static:inset-ring-border-control sb:active:translate-y-px sb:state-disabled:cursor-not-allowed sb:state-disabled:active:translate-y-0 sb:state-disabled:text-text-muted sb:forced-colors:state-on:border-2 sb:forced-colors:state-on:[border-color:Highlight] sb:forced-colors:state-disabled:[color:GrayText] sb:forced-colors:state-disabled:line-through`,
    // The author's own control inside, in its `<label>` (ADR-0041 §4): the item looks as it does without one,
    // also before scripts load. The label takes the padding, so all of the item answers a press.
    `sb:has-[>label>input:focus-visible]:outline-hidden sb:has-[>label>input:focus-visible]:ring-focus sb:has-[>label>input:focus-visible]:ring-focus-ring sb:has-[>label>input:focus-visible]:ring-offset-2 sb:has-[>label>input:focus-visible]:ring-offset-surface sb:has-[>label>input:checked]:segment-static:bg-surface sb:has-[>label>input:checked]:font-semibold sb:has-[>label>input:checked]:segment-static:inset-ring sb:has-[>label>input:checked]:segment-static:inset-ring-border-control sb:has-[>label>input:disabled]:cursor-not-allowed sb:has-[>label>input:disabled]:active:translate-y-0 sb:has-[>label>input:disabled]:text-text-muted sb:forced-colors:has-[>label>input:checked]:border-2 sb:forced-colors:has-[>label>input:checked]:[border-color:Highlight] sb:forced-colors:has-[>label>input:disabled]:[color:GrayText] sb:forced-colors:has-[>label>input:disabled]:line-through sb:has-[>label>input]:relative sb:has-[>label>input]:p-0 sb:[&>label:has(>input)]:flex sb:[&>label:has(>input)]:flex-1 sb:[&>label:has(>input)]:self-stretch sb:[&>label:has(>input)]:cursor-[inherit] sb:[&>label>input]:sr-only sb:[&>label:has(>input)]:items-center sb:[&>label:has(>input)]:justify-center sb:[&>label:has(>input)]:gap-1 sb:[&>label:has(>input)]:px-3 sb:[&>label:has(>input)]:py-1.5`,
    options.class
  );
}
