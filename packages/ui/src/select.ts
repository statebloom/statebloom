// Select: class strings for `@statebloom/view`'s headless compound `overlays/select.ts`.
// `selectClass()` styles the `<sb-select>` Root, `selectTriggerClass()` the `<sb-select-trigger>`,
// `selectContentClass()` the `<sb-select-content>` listbox and `selectItemClass()` each
// `<sb-select-item>`; a consumer applies them through `class`. Same shape as `radio-card.ts`;
// `select.ts` does not change. Design reasoning: packages/ui/DESIGN.md, "select.ts".
//
// Rules:
//   - Look: the trigger follows `input.ts`'s field (border-control border, `rounded-control`,
//     surface, `text-sm`, the focus ring), the content follows the other popups (`date-picker.ts`'s
//     panel, the combobox listbox): surface, border, `rounded-control`, `shadow-overlay`.
//   - State selectors: `state-open:` (trigger, content), `state-placeholder:` (trigger),
//     `state-disabled:` (trigger, item) and `state-selected:` (item), declared in
//     packages/ui/variants.css; without that import these strings compile to nothing. The
//     highlighted item is the root's roving highlight, which the item mirrors as the ADR-0008
//     `data-highlighted` attribute, so it is styled `data-[highlighted]:`, as `menuItemClass()`
//     (`menu.ts`) is: the accent tint and a one-pixel outline that has 3:1 (WCAG 1.4.11).
//   - Indicators: the trigger's chevron and the selected item's check mark are drawn by the part's
//     own `::after` / `::before` from two borders, with empty content, so assistive technology reads
//     only the part's text and ARIA. Rotation and border width are shape changes and survive forced
//     colors. No element is added.
//   - Motion: only the chevron's `rotate`/`translate` transition, and `motion-reduce:` removes it.
//   - Disabled is muted text, never opacity; under forced colors `GrayText` plus a shape change
//     (`border-dashed` on the trigger, `line-through` on an item).
//   - No `display` on the content: the Root hides it with the `hidden` attribute, which a display
//     utility would override.
import { cn } from './cn.js';
import { CONTROL_MIN_BLOCK_CLASS } from './control-size.js';
import { TARGET_SIZE_MIN_BLOCK_CLASS } from './target-size.js';

/** Options for `selectClass()`. */
export interface SelectClassOptions {
  /**
   * Escape-hatch extra classes on the `<sb-select>` Root: the override contract (§2/§9). Merged last
   * through `cn`. Once `@statebloom/ui/merge` is loaded, a conflicting consumer utility
   * deterministically wins.
   */
  readonly class?: string;
}

/** One size scale everywhere (§1), the same steps as `<sb-input>`'s `size`: `sm` 32px, `md` (the
 * default) 40px, `lg` 48px, each a floor rather than a fixed height. */
export type SelectSize = 'sm' | 'md' | 'lg';

/** Options for `selectTriggerClass()`. */
export interface SelectTriggerClassOptions {
  /**
   * Escape-hatch extra classes on the `<sb-select-trigger>`: the override contract (§2/§9). Merged
   * last through `cn`. Once `@statebloom/ui/merge` is loaded, a conflicting consumer utility
   * deterministically wins.
   */
  readonly class?: string;
  /** Height floor, padding and type size; see {@link SelectSize}. Defaults to `'md'`. */
  readonly size?: SelectSize;
}

// size → the minimum height every control of that size has, padding and type size.
const selectTriggerSizes: Record<SelectSize, string> = {
  sm: `${CONTROL_MIN_BLOCK_CLASS.sm} sb:px-3 sb:py-0.5 sb:text-sm`,
  md: `${CONTROL_MIN_BLOCK_CLASS.md} sb:px-3 sb:py-1 sb:text-sm`,
  lg: `${CONTROL_MIN_BLOCK_CLASS.lg} sb:px-4 sb:py-1.5 sb:text-base`,
};

/** Options for `selectContentClass()`. */
export interface SelectContentClassOptions {
  /**
   * Escape-hatch extra classes on the `<sb-select-content>` listbox: the override contract (§2/§9).
   * Merged last through `cn`. Once `@statebloom/ui/merge` is loaded, a conflicting consumer utility
   * deterministically wins.
   */
  readonly class?: string;
}

/** Options for `selectItemClass()`. */
export interface SelectItemClassOptions {
  /**
   * Escape-hatch extra classes on each `<sb-select-item>`: the override contract (§2/§9). Merged last
   * through `cn`. Once `@statebloom/ui/merge` is loaded, a conflicting consumer utility
   * deterministically wins.
   */
  readonly class?: string;
}

/**
 * Classes for the `<sb-select>` Root: a block box, because a custom element defaults to
 * `display: inline`, so the full-width trigger has a box of its own to fill.
 */
export function selectClass(options: SelectClassOptions = {}): string {
  return cn('sb:block sb:w-full sb:min-w-0', options.class);
}

/**
 * Field classes for the `<sb-select-trigger>`, matching `<sb-input>`'s field. Purely visual: it
 * selects off the trigger's `:state(open)`, `:state(placeholder)` and `:state(disabled)`, and
 * adds no attribute, listener or element. The open/closed chevron is the trigger's own `::after`. The height is a minimum: in multiple mode the trigger
 * shows every selected label and may wrap. `size` picks the same steps as `<sb-input>`'s `size`.
 *
 * ```ts
 * html`<span id="fruit-label">Fruit</span>
 *   <sb-select class=${selectClass()} value="apple">
 *     <sb-select-trigger aria-labelledby="fruit-label" class=${selectTriggerClass()}>
 *       Choose a fruit
 *     </sb-select-trigger>
 *     <sb-select-content aria-labelledby="fruit-label" class=${selectContentClass()}>
 *       <sb-select-item class=${selectItemClass()} value="apple">Apple</sb-select-item>
 *       <sb-select-item class=${selectItemClass()} value="pear">Pear</sb-select-item>
 *     </sb-select-content>
 *   </sb-select>`
 * ```
 */
export function selectTriggerClass(options: SelectTriggerClassOptions = {}): string {
  return cn(
    "sb:flex sb:w-full sb:min-w-0 sb:cursor-pointer sb:items-center sb:justify-between sb:gap-3 sb:rounded-control sb:border sb:border-border-control sb:bg-surface sb:text-start sb:text-app-fg sb:focus-visible:outline-hidden sb:focus-visible:ring-focus sb:focus-visible:ring-focus-ring sb:after:block sb:after:size-2 sb:after:shrink-0 sb:after:-translate-y-0.5 sb:after:rotate-45 sb:after:border-r-2 sb:after:border-b-2 sb:after:border-current sb:after:content-[''] sb:after:transition-[rotate,translate] sb:after:duration-fast sb:after:ease-standard sb:motion-reduce:after:transition-none sb:state-open:ring-focus sb:state-open:ring-focus-ring sb:state-open:after:translate-y-0.5 sb:state-open:after:rotate-[225deg] sb:state-placeholder:text-text-soft sb:active:translate-y-px sb:state-disabled:cursor-not-allowed sb:state-disabled:active:translate-y-0 sb:state-disabled:text-text-muted sb:forced-colors:state-disabled:border-dashed sb:forced-colors:state-disabled:[color:GrayText]",
    selectTriggerSizes[options.size ?? 'md'],
    options.class
  );
}

/**
 * Popup classes for the `<sb-select-content>` listbox: the surface, border, radius and
 * `shadow-overlay` of the package's other popups, scrolling past `max-h-60`. The Root positions it
 * (`position: fixed`) and hides it with `hidden` while closed.
 */
export function selectContentClass(options: SelectContentClassOptions = {}): string {
  return cn(
    'sb:z-overlay sb:max-h-60 sb:min-w-48 sb:overflow-auto sb:rounded-control sb:border sb:border-border sb:bg-surface sb:py-1 sb:text-sm sb:text-app-fg sb:shadow-overlay',
    options.class
  );
}

/**
 * Row classes for one `<sb-select-item>`. Purely visual: it selects off the item's
 * `:state(selected)`/`:state(disabled)` custom states and the `data-highlighted` attribute the item
 * mirrors from the Root's highlight, and adds no attribute, listener or element. A selected item shows
 * a check mark drawn by its own `::before`; the space is kept on every row so labels line up.
 */
export function selectItemClass(options: SelectItemClassOptions = {}): string {
  return cn(
    `sb:flex ${TARGET_SIZE_MIN_BLOCK_CLASS} sb:cursor-pointer sb:items-center sb:gap-2 sb:px-3 sb:py-2 sb:text-app-fg sb:transition-colors sb:duration-fast sb:ease-standard sb:before:block sb:before:h-2.5 sb:before:w-1.5 sb:before:shrink-0 sb:before:-translate-y-0.5 sb:before:rotate-45 sb:before:content-[''] sb:data-[highlighted]:bg-accent-soft sb:data-[highlighted]:text-accent-soft-text sb:data-[highlighted]:outline-solid sb:data-[highlighted]:outline-1 sb:data-[highlighted]:-outline-offset-1 sb:data-[highlighted]:outline-focus-ring sb:state-selected:font-medium sb:state-selected:before:border-r-2 sb:state-selected:before:border-b-2 sb:state-selected:before:border-current sb:state-disabled:cursor-not-allowed sb:state-disabled:text-text-muted sb:forced-colors:data-[highlighted]:outline sb:forced-colors:data-[highlighted]:outline-2 sb:forced-colors:data-[highlighted]:-outline-offset-2 sb:forced-colors:data-[highlighted]:[outline-color:Highlight] sb:forced-colors:state-disabled:line-through sb:forced-colors:state-disabled:[color:GrayText]`,
    options.class
  );
}
