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

// size → height floor, padding and type size, matching `input.ts`'s `inputSizes` step for step
// with `min-h-*` in place of `h-*` (see `selectTriggerClass()` for why the trigger takes a floor).
const selectTriggerSizes: Record<SelectSize, string> = {
  sm: 'min-h-8 px-3 py-1 text-sm',
  md: 'min-h-10 px-3 py-2 text-sm',
  lg: 'min-h-12 px-4 py-2.5 text-base',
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
  return cn('block w-full min-w-0', options.class);
}

/**
 * Field classes for the `<sb-select-trigger>`, matching `<sb-input>`'s field. Purely visual: it
 * selects off the trigger's `:state(open)`, `:state(placeholder)` and `:state(disabled)`, and
 * adds no attribute, listener or element. The open/closed chevron is the trigger's own `::after`. A `min-h-*` floor rather than `<sb-input>`'s fixed `h-*`: in multiple mode the trigger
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
    "flex w-full min-w-0 cursor-pointer items-center justify-between gap-3 rounded-control border border-border-control bg-surface text-start text-app-fg focus-visible:outline-hidden focus-visible:ring-focus focus-visible:ring-focus-ring after:block after:size-2 after:shrink-0 after:-translate-y-0.5 after:rotate-45 after:border-r-2 after:border-b-2 after:border-current after:content-[''] after:transition-[rotate,translate] after:duration-fast after:ease-standard motion-reduce:after:transition-none state-open:ring-focus state-open:ring-focus-ring state-open:after:translate-y-0.5 state-open:after:rotate-[225deg] state-placeholder:text-text-soft state-disabled:cursor-not-allowed state-disabled:text-text-muted forced-colors:state-disabled:border-dashed forced-colors:state-disabled:[color:GrayText]",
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
    'z-overlay max-h-60 min-w-48 overflow-auto rounded-control border border-border bg-surface py-1 text-sm text-app-fg shadow-overlay',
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
    `flex ${TARGET_SIZE_MIN_BLOCK_CLASS} cursor-pointer items-center gap-2 px-3 py-2 text-app-fg transition-colors duration-fast ease-standard before:block before:h-2.5 before:w-1.5 before:shrink-0 before:-translate-y-0.5 before:rotate-45 before:content-[''] data-[highlighted]:bg-accent-soft data-[highlighted]:text-accent-soft-text data-[highlighted]:outline-solid data-[highlighted]:outline-1 data-[highlighted]:-outline-offset-1 data-[highlighted]:outline-focus-ring state-selected:font-medium state-selected:before:border-r-2 state-selected:before:border-b-2 state-selected:before:border-current state-disabled:cursor-not-allowed state-disabled:text-text-muted forced-colors:data-[highlighted]:outline forced-colors:data-[highlighted]:outline-2 forced-colors:data-[highlighted]:-outline-offset-2 forced-colors:data-[highlighted]:[outline-color:Highlight] forced-colors:state-disabled:line-through forced-colors:state-disabled:[color:GrayText]`,
    options.class
  );
}
