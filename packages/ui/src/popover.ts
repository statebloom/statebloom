// Popover: class strings for `@statebloom/view`'s headless `overlays/popover-element.ts`
// (`<sb-popover>`). The element renders nothing: the `[data-popover-trigger]` button and the
// `[data-popover-content]` panel are markup the consumer writes. `popoverTriggerClass()` styles the
// trigger and `popoverContentClass()` the panel; a consumer applies them through `class`. Same shape
// as `radio-card.ts`; the element does not change. Design reasoning: packages/ui/DESIGN.md,
// "popover.ts".
//
// Rules:
//   - Hooks are the attributes the element writes on consumer-authored nodes (ADR-0008: these are
//     not custom elements, so there is no `:state()`): `data-state="open"|"closed"` on the trigger.
//     The panel needs no state selector, because the element hides it while closed (`hidden` and the
//     Popover API).
//   - Look: the trigger is `button.ts`'s small outline button, the panel copies the package's other
//     popups (`menu.ts`, `select.ts`, `date-picker.ts`'s calendar): surface, border,
//     `rounded-control`, `shadow-overlay`, plus body padding.
//   - Open trigger: the muted surface (`data-state="open"`), and under forced colors, where that
//     background is replaced, an inset `Highlight` outline (a non-colour change), as in
//     `menu.ts`'s menubar item.
//   - The panel sets no `display`: the element hides it through `hidden` and the Popover API, and a
//     `display` utility would override both. `m-0` matches the margin the anchor positioning writes.
//   - Motion: none of its own. The panel appears and disappears at once, and the trigger keeps only
//     `button.ts`'s colour transition.
//   - The trigger is a `<button>` and the island stylesheet has no reset: `buttonClass()` already
//     sets its background, and `font-[family-name:inherit]` replaces the user agent's button font
//     (the `family-name:` hint keeps `cn` from reading it as a weight).
import { buttonClass } from './button.js';
import { cn } from './cn.js';

/** Options for `popoverTriggerClass()`. */
export interface PopoverTriggerClassOptions {
  /**
   * Escape-hatch extra classes on the `[data-popover-trigger]` button: the override contract
   * (§2/§9). Merged last through `cn`. Once `@statebloom/ui/merge` is loaded, a conflicting consumer
   * utility deterministically wins.
   */
  readonly class?: string;
}

/** Options for `popoverContentClass()`. */
export interface PopoverContentClassOptions {
  /**
   * Escape-hatch extra classes on the `[data-popover-content]` panel: the override contract (§2/§9).
   * Merged last through `cn`. Once `@statebloom/ui/merge` is loaded, a conflicting consumer utility
   * deterministically wins.
   */
  readonly class?: string;
}

/**
 * Classes for a `<sb-popover>`'s `[data-popover-trigger]` button: `button.ts`'s small outline
 * button, which keeps the muted surface while the popover is open (`data-state="open"`, written by
 * the element). Purely visual: it adds no attribute, listener or element.
 *
 * ```ts
 * html`<sb-popover>
 *   <button type="button" data-popover-trigger class=${popoverTriggerClass()}>Share</button>
 *   <div data-popover-content role="dialog" aria-labelledby="share-title" class=${popoverContentClass()}>
 *     <div id="share-title">Share this document</div>
 *     …
 *   </div>
 * </sb-popover>`
 * ```
 */
export function popoverTriggerClass(options: PopoverTriggerClassOptions = {}): string {
  return cn(
    buttonClass({ size: 'sm', variant: 'outline' }),
    'font-[family-name:inherit] data-[state=open]:bg-surface-muted forced-colors:data-[state=open]:outline-solid forced-colors:data-[state=open]:outline-2 forced-colors:data-[state=open]:-outline-offset-2 forced-colors:data-[state=open]:[outline-color:Highlight]',
    options.class
  );
}

/**
 * Classes for the `[data-popover-content]` panel: a surface with a border, the package's medium
 * radius, `shadow-overlay` and body padding, like the package's other popups. `w-72`, capped at the
 * viewport less a 1rem gutter on each side, so text wraps at a predictable width and the panel fits
 * at 320 CSS px. Sets no `display` (see this file's header).
 */
export function popoverContentClass(options: PopoverContentClassOptions = {}): string {
  return cn(
    'm-0 w-72 max-w-[calc(100vw-2rem)] rounded-control border border-border bg-surface p-4 text-start text-sm font-normal text-app-fg shadow-overlay',
    options.class
  );
}
