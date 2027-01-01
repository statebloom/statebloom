// Accordion: class strings for `@statebloom/view`'s headless `accordion.ts`. `accordionClass()`
// styles the Root, `accordionItemClass()` each `<sb-accordion-item>`, `accordionHeadingClass()` the
// heading the consumer wraps each trigger in, `accordionTriggerClass()` each
// `<sb-accordion-trigger>` and `accordionPanelClass()` each `<sb-accordion-panel>`; a consumer applies
// them through `class`. Same shape as `radio-card.ts`; `accordion.ts` does not change. Design
// reasoning: packages/ui/DESIGN.md, "accordion.ts".
//
// Rules:
//   - Selectors are `state-open:`/`state-disabled:` (`:state(…)` from `ElementInternals.states`),
//     declared in packages/ui/variants.css; without that import these strings compile to nothing.
//     There is no `state-closed`: closed is the base rule.
//   - Structure / focus: `<sb-accordion-trigger>` is the one interactive element of an item and is
//     the full-width row itself; `focus-visible:` applies to it directly. The ring is inset because
//     the row is flush with the Root's border.
//   - Indicator: a chevron drawn by the trigger's own `::after` from two borders, pointing down when
//     closed and up when open. A rotation is a shape change, so it survives forced colors, and its
//     borders are `currentColor`. No element is added.
//   - Motion: only the chevron's `rotate` transitions, and `motion-reduce:` removes it. Never a layout
//     property (`pnpm run check:layout-animations`).
//   - Disabled: `state-disabled:text-text-muted`, never opacity, plus
//     `forced-colors:state-disabled:line-through`, as in `segmented-control.ts`.
//   - Panel padding: the primitive zeroes the panel's padding inline while it is collapsed and clears
//     that on expand, so the padding here applies to an open panel only.
import { cn } from './cn.js';
import { TARGET_SIZE_MIN_BLOCK_CLASS } from './target-size.js';

/** Options for `accordionClass()`. */
export interface AccordionClassOptions {
  /**
   * Escape-hatch extra classes on the `<sb-accordion>` Root: the override contract (§2/§9). Merged
   * last through `cn`. Once `@statebloom/ui/merge` is loaded, a conflicting consumer utility
   * deterministically wins.
   */
  readonly class?: string;
}

/** Options for `accordionItemClass()`. */
export interface AccordionItemClassOptions {
  /**
   * Escape-hatch extra classes on each `<sb-accordion-item>`: the override contract (§2/§9). Merged
   * last through `cn`. Once `@statebloom/ui/merge` is loaded, a conflicting consumer utility
   * deterministically wins.
   */
  readonly class?: string;
}

/** Options for `accordionHeadingClass()`. */
export interface AccordionHeadingClassOptions {
  /**
   * Escape-hatch extra classes on the heading element that wraps each trigger: the override contract
   * (§2/§9). Merged last through `cn`. Once `@statebloom/ui/merge` is loaded, a conflicting consumer
   * utility deterministically wins.
   */
  readonly class?: string;
}

/** Options for `accordionTriggerClass()`. */
export interface AccordionTriggerClassOptions {
  /**
   * Escape-hatch extra classes on each `<sb-accordion-trigger>`: the override contract (§2/§9).
   * Merged last through `cn`. Once `@statebloom/ui/merge` is loaded, a conflicting consumer utility
   * deterministically wins.
   */
  readonly class?: string;
}

/** Options for `accordionPanelClass()`. */
export interface AccordionPanelClassOptions {
  /**
   * Escape-hatch extra classes on each `<sb-accordion-panel>`: the override contract (§2/§9). Merged
   * last through `cn`. Once `@statebloom/ui/merge` is loaded, a conflicting consumer utility
   * deterministically wins.
   */
  readonly class?: string;
}

/**
 * Classes for the `<sb-accordion>` Root: a bordered, rounded surface whose items are separated by a
 * one-pixel rule. `block` because a custom element defaults to `display: inline`; `overflow-hidden`
 * so a hovered first or last trigger row follows the rounded corners.
 */
export function accordionClass(options: AccordionClassOptions = {}): string {
  return cn(
    'sb:block sb:w-full sb:min-w-0 sb:divide-y sb:divide-border sb:overflow-hidden sb:rounded-surface sb:border sb:border-border sb:bg-surface sb:text-app-fg',
    options.class
  );
}

/**
 * Classes for one `<sb-accordion-item>`: a block, so the Root's rule between items draws across the
 * full width.
 */
export function accordionItemClass(options: AccordionItemClassOptions = {}): string {
  return cn('sb:block sb:min-w-0', options.class);
}

/**
 * Classes for the heading element (`<h3>`, or the level that fits the page) the consumer wraps each
 * trigger in, as the APG accordion pattern asks. It removes the user agent's heading margin and size
 * so the trigger row sets the look; the heading level stays the consumer's.
 */
export function accordionHeadingClass(options: AccordionHeadingClassOptions = {}): string {
  return cn('sb:m-0 sb:text-sm sb:font-medium', options.class);
}

/**
 * Row classes for one `<sb-accordion-trigger>`. Purely visual: it only selects off `accordion.ts`'s
 * `:state(open)`/`:state(disabled)` custom states and adds no attribute, no listener, no element.
 * The open/closed chevron is the trigger's own `::after`. See this file's header for the focus,
 * forced-colors, disabled and motion decisions.
 *
 * ```ts
 * html`<sb-accordion class=${accordionClass()} collapsible>
 *   <sb-accordion-item class=${accordionItemClass()} value="shipping">
 *     <h3 class=${accordionHeadingClass()}>
 *       <sb-accordion-trigger class=${accordionTriggerClass()}>Shipping</sb-accordion-trigger>
 *     </h3>
 *     <sb-accordion-panel class=${accordionPanelClass()}>Orders ship in two days.</sb-accordion-panel>
 *   </sb-accordion-item>
 * </sb-accordion>`
 * ```
 */
export function accordionTriggerClass(options: AccordionTriggerClassOptions = {}): string {
  return cn(
    `sb:flex sb:w-full sb:min-w-0 ${TARGET_SIZE_MIN_BLOCK_CLASS} sb:cursor-pointer sb:items-center sb:justify-between sb:gap-3 sb:px-4 sb:py-3 sb:text-start sb:text-sm sb:font-medium sb:text-app-fg sb:transition-colors sb:duration-fast sb:ease-standard sb:hover:bg-surface-muted sb:active:translate-y-px sb:active:bg-surface-muted sb:focus-visible:outline-hidden sb:focus-visible:ring-focus sb:focus-visible:ring-inset sb:focus-visible:ring-focus-ring sb:after:block sb:after:size-2 sb:after:shrink-0 sb:after:-translate-y-0.5 sb:after:rotate-45 sb:after:border-r-2 sb:after:border-b-2 sb:after:border-current sb:after:content-[''] sb:after:transition-[rotate,translate] sb:after:duration-fast sb:after:ease-standard sb:motion-reduce:after:transition-none sb:state-open:after:translate-y-0.5 sb:state-open:after:rotate-[225deg] sb:state-disabled:cursor-not-allowed sb:state-disabled:text-text-muted sb:state-disabled:hover:bg-transparent sb:state-disabled:active:translate-y-0 sb:state-disabled:active:bg-transparent sb:forced-colors:state-disabled:[color:GrayText] sb:forced-colors:state-disabled:line-through`,
    options.class
  );
}

/**
 * Body classes for one `<sb-accordion-panel>`: padding aligned with the trigger's text. The panel
 * keeps its own `display: block`; the padding shows only while it is open (see this file's header).
 */
export function accordionPanelClass(options: AccordionPanelClassOptions = {}): string {
  return cn('sb:block sb:px-4 sb:pb-4 sb:text-sm sb:text-app-fg', options.class);
}
