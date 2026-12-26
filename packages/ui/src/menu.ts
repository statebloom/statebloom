// Menu: class strings for `@statebloom/view`'s three headless menu elements, `menu-element.ts`
// (`<sb-menu>`), `context-menu-element.ts` (`<sb-context-menu>`) and `menubar-element.ts`
// (`<sb-menubar>`). All three render nothing and share one menu behaviour (`menu-tree.ts`), so one
// popup, item, separator and label look serves them all; only the part that opens the menu differs:
// `menuTriggerClass()` for a dropdown button, `contextMenuTriggerClass()` for a right-click target
// area, `menubarClass()` plus `menubarTriggerClass()` for a menubar. A consumer applies them through
// `class`. Same shape as `radio-card.ts`; the elements do not change. Design reasoning:
// packages/ui/DESIGN.md, "menu.ts".
//
// Rules:
//   - Hooks are the attributes the elements write on consumer-authored nodes (ADR-0008: these are
//     not custom elements, so there is no `:state()`): `data-state="open"|"closed"` on a dropdown
//     trigger, a menubar item and a submenu-owning item; `data-submenu` on a submenu-owning item;
//     `data-context-menu-open` on a context-menu target; `data-highlighted` on the roving item.
//     Disabled is `aria-disabled="true"`, which the consumer writes and the elements read to refuse
//     activation; it is the only disabled hook, so the look and the behaviour key off the same
//     attribute, and the only ARIA attribute styled here (`pnpm run check:aria-styling`).
//   - Never `data-highlighted` on a menubar item: the menubar keeps it on one top-level item at all
//     times (its roving tab stop), open or not. The menubar item's open look is `data-state`.
//   - Highlight: `data-highlighted` moves real focus with it, so the item carries no focus ring; the
//     highlight is the focus indicator. The accent tint is close to the popup's surface in every
//     theme, so a one-pixel inset outline in the focus ring's colour gives it the 3:1 of WCAG 1.4.11.
//     Under forced colors the background is replaced and the outline is a 2px `Highlight` one.
//   - Open indicators are chevrons drawn by `::after` from two `currentColor` borders: down on a
//     dropdown trigger (up while open), inline-end on a submenu-owning item. A rotation survives
//     forced colors. Only `rotate`/`translate` transition, and `motion-reduce:` removes that.
//   - Disabled: `aria-disabled:text-text-muted`, never opacity, plus `GrayText` and `line-through`
//     under forced colors, as in `segmented-control.ts`.
//   - Every class is written out in full (no string built from a variant prefix), because Tailwind
//     finds utilities by scanning this source text.
//   - The popup sets no `display`: the elements hide it through `hidden` and the Popover API, and a
//     `display` utility would override both.
//   - `<button>` parts get `bg-transparent`, `border-0` and `font-[family-name:inherit]`: the island
//     stylesheet has no reset, so a bare button keeps the user agent's face. The `family-name:` hint
//     keeps `cn` from reading a bare `font-[inherit]` as a weight and dropping `font-medium`.
import { buttonClass } from './button.js';
import { cn } from './cn.js';
import { TARGET_SIZE_MIN_BLOCK_CLASS } from './target-size.js';

/** Options for `menuTriggerClass()`. */
export interface MenuTriggerClassOptions {
  /**
   * Escape-hatch extra classes on the `[data-menu-trigger]` button: the override contract (§2/§9).
   * Merged last through `cn`. Once `@statebloom/ui/merge` is loaded, a conflicting consumer utility
   * deterministically wins.
   */
  readonly class?: string;
}

/** Options for `contextMenuTriggerClass()`. */
export interface ContextMenuTriggerClassOptions {
  /**
   * Escape-hatch extra classes on the `[data-context-menu-trigger]` target area: the override
   * contract (§2/§9). Merged last through `cn`. Once `@statebloom/ui/merge` is loaded, a conflicting
   * consumer utility deterministically wins.
   */
  readonly class?: string;
}

/** Options for `menubarClass()`. */
export interface MenubarClassOptions {
  /**
   * Escape-hatch extra classes on the `<sb-menubar>` host: the override contract (§2/§9). Merged
   * last through `cn`. Once `@statebloom/ui/merge` is loaded, a conflicting consumer utility
   * deterministically wins.
   */
  readonly class?: string;
}

/** Options for `menubarTriggerClass()`. */
export interface MenubarTriggerClassOptions {
  /**
   * Escape-hatch extra classes on each `[data-menubar-item]`: the override contract (§2/§9). Merged
   * last through `cn`. Once `@statebloom/ui/merge` is loaded, a conflicting consumer utility
   * deterministically wins.
   */
  readonly class?: string;
}

/** Options for `menuContentClass()`. */
export interface MenuContentClassOptions {
  /**
   * Escape-hatch extra classes on the popup (`[data-menu-content]` or
   * `[data-context-menu-content]`): the override contract (§2/§9). Merged last through `cn`. Once
   * `@statebloom/ui/merge` is loaded, a conflicting consumer utility deterministically wins.
   */
  readonly class?: string;
}

/** Options for `menuItemClass()`. */
export interface MenuItemClassOptions {
  /**
   * Escape-hatch extra classes on each item (`[data-menu-item]` or `[data-context-menu-item]`): the
   * override contract (§2/§9). Merged last through `cn`. Once `@statebloom/ui/merge` is loaded, a
   * conflicting consumer utility deterministically wins.
   */
  readonly class?: string;
}

/** Options for `menuSeparatorClass()`. */
export interface MenuSeparatorClassOptions {
  /**
   * Escape-hatch extra classes on a `role="separator"` element inside the popup: the override
   * contract (§2/§9). Merged last through `cn`. Once `@statebloom/ui/merge` is loaded, a conflicting
   * consumer utility deterministically wins.
   */
  readonly class?: string;
}

/** Options for `menuLabelClass()`. */
export interface MenuLabelClassOptions {
  /**
   * Escape-hatch extra classes on a group label inside the popup: the override contract (§2/§9).
   * Merged last through `cn`. Once `@statebloom/ui/merge` is loaded, a conflicting consumer utility
   * deterministically wins.
   */
  readonly class?: string;
}

// The chevron: a square's right and bottom borders in `currentColor`, rotated into place. The
// dropdown trigger's points down (up while open); a submenu-owning item's points to the inline end.
//
// The non-colour mark for a highlighted or open row under forced colors, where the background is
// replaced, is an inset `Highlight` outline. `outline-solid` is explicit because `outline-none` on
// the same element sets the outline style to `none`.

/**
 * Classes for a `<sb-menu>`'s `[data-menu-trigger]` button: `button.ts`'s small outline button,
 * plus a chevron that points down and turns up while the menu is open (`data-state="open"`, written
 * by the element). Remove the chevron with `class: 'after:hidden'` for an icon-only trigger.
 *
 * ```ts
 * html`<sb-menu>
 *   <button type="button" data-menu-trigger class=${menuTriggerClass()}>Actions</button>
 *   <div data-menu-content class=${menuContentClass()}>
 *     <button type="button" data-menu-item class=${menuItemClass()} @click=${rename}>Rename</button>
 *     <div role="separator" class=${menuSeparatorClass()}></div>
 *     <button type="button" data-menu-item class=${menuItemClass()} aria-disabled="true">Archive</button>
 *   </div>
 * </sb-menu>`
 * ```
 */
export function menuTriggerClass(options: MenuTriggerClassOptions = {}): string {
  return cn(
    buttonClass({ size: 'sm', variant: 'outline' }),
    "font-[family-name:inherit] data-[state=open]:bg-surface-muted after:block after:size-2 after:shrink-0 after:-translate-y-0.5 after:rotate-45 after:border-r-2 after:border-b-2 after:border-current after:content-[''] after:transition-[rotate,translate] after:duration-fast after:ease-standard motion-reduce:after:transition-none data-[state=open]:after:translate-y-0.5 data-[state=open]:after:rotate-[225deg]",
    options.class
  );
}

/**
 * Classes for a `<sb-context-menu>`'s `[data-context-menu-trigger]`: the target area a right-click,
 * Shift+F10, the ContextMenu key, Enter or Space opens the menu on. A dashed outline marks it as a
 * region; while the menu is open (`data-context-menu-open`) the border turns solid and
 * accent-coloured. The element makes the area focusable, and gives it `role="button"` when it is a plain
 * element with no controls inside.
 */
export function contextMenuTriggerClass(options: ContextMenuTriggerClassOptions = {}): string {
  return cn(
    'flex min-h-24 w-full min-w-0 cursor-context-menu items-center justify-center rounded-surface border border-dashed border-border-control bg-surface-muted p-6 text-center text-sm text-app-fg transition-colors duration-fast ease-standard select-none focus-visible:outline-hidden focus-visible:ring-focus focus-visible:ring-focus-ring focus-visible:ring-offset-2 focus-visible:ring-offset-surface data-[context-menu-open]:border-solid data-[context-menu-open]:border-[color:var(--accent-strong)] forced-colors:data-[context-menu-open]:border-2 forced-colors:data-[context-menu-open]:[border-color:Highlight]',
    options.class
  );
}

/**
 * Classes for the `<sb-menubar>` host: a bordered row of top-level items that wraps rather than
 * overflowing at narrow widths. `flex` because a custom element defaults to `display: inline`.
 */
export function menubarClass(options: MenubarClassOptions = {}): string {
  return cn(
    'flex w-fit max-w-full min-w-0 flex-wrap items-center gap-1 rounded-control border border-border bg-surface p-1 text-app-fg',
    options.class
  );
}

/**
 * Classes for one top-level `[data-menubar-item]`: a quiet item that takes the muted surface on
 * hover, while it is pressed (`active:`, the only feedback a touch screen gets) and while its menu
 * is open (`data-state="open"`). Its popup is the element right after it:
 *
 * ```ts
 * html`<sb-menubar aria-label="Document" class=${menubarClass()}>
 *   <button type="button" data-menubar-item class=${menubarTriggerClass()}>File</button>
 *   <div data-menu-content class=${menuContentClass()}>
 *     <button type="button" data-menu-item class=${menuItemClass()}>New</button>
 *   </div>
 * </sb-menubar>`
 * ```
 */
export function menubarTriggerClass(options: MenubarTriggerClassOptions = {}): string {
  return cn(
    `inline-flex ${TARGET_SIZE_MIN_BLOCK_CLASS} cursor-default items-center rounded-[calc(var(--sb-radius-md)-4px)] border-0 bg-transparent px-3 py-1.5 font-[family-name:inherit] text-sm font-medium text-app-fg transition-colors duration-fast ease-standard select-none hover:bg-surface-muted active:bg-surface-muted focus-visible:outline-hidden focus-visible:ring-focus focus-visible:ring-focus-ring data-[state=open]:bg-surface-muted aria-disabled:cursor-not-allowed aria-disabled:text-text-muted aria-disabled:hover:bg-transparent aria-disabled:active:bg-transparent forced-colors:data-[state=open]:outline-solid forced-colors:data-[state=open]:outline-2 forced-colors:data-[state=open]:-outline-offset-2 forced-colors:data-[state=open]:[outline-color:Highlight] forced-colors:aria-disabled:[color:GrayText] forced-colors:aria-disabled:line-through`,
    options.class
  );
}

/**
 * Classes for every popup of the three elements, submenus included (`[data-menu-content]`,
 * `[data-context-menu-content]`): a surface with a border, the package's medium radius and
 * `shadow-overlay`, like `date-picker.ts`'s calendar popover. `m-0` matches the margin the anchor
 * positioning writes; the popup's `display` stays the element's.
 */
export function menuContentClass(options: MenuContentClassOptions = {}): string {
  return cn(
    'm-0 min-w-40 rounded-control border border-border bg-surface p-1 text-sm font-normal text-app-fg shadow-overlay',
    options.class
  );
}

/**
 * Row classes for one menu item. The highlighted row (`data-highlighted`, the keyboard and pointer
 * highlight, which also holds focus) takes the accent tint and a thin outline; a disabled row
 * (`aria-disabled="true"`) is muted and has a neutral tint inside that outline. An item that owns a
 * submenu (`data-submenu`), in any of the three elements, shows a chevron at its inline end
 * and stays highlighted while the submenu has focus. The submenu is the element right after it:
 *
 * ```ts
 * html`<button type="button" data-menu-item class=${menuItemClass()}>Share</button>
 *   <div data-menu-content class=${menuContentClass()}>
 *     <button type="button" data-menu-item class=${menuItemClass()}>Email</button>
 *   </div>`
 * ```
 *
 * See this file's header for the forced-colors and motion decisions.
 */
export function menuItemClass(options: MenuItemClassOptions = {}): string {
  return cn(
    `flex w-full min-w-0 ${TARGET_SIZE_MIN_BLOCK_CLASS} cursor-default items-center gap-2 rounded-[calc(var(--sb-radius-md)-4px)] border-0 bg-transparent px-2 py-1.5 text-start font-[family-name:inherit] text-sm font-normal text-app-fg outline-none transition-colors duration-fast ease-standard select-none data-[highlighted]:bg-accent-soft data-[highlighted]:text-accent-soft-text data-[highlighted]:outline-solid data-[highlighted]:outline-1 data-[highlighted]:-outline-offset-1 data-[highlighted]:outline-focus-ring forced-colors:data-[highlighted]:outline-solid forced-colors:data-[highlighted]:outline-2 forced-colors:data-[highlighted]:-outline-offset-2 forced-colors:data-[highlighted]:[outline-color:Highlight] aria-disabled:cursor-not-allowed aria-disabled:text-text-muted aria-disabled:data-[highlighted]:bg-surface-muted aria-disabled:data-[highlighted]:text-text-muted forced-colors:aria-disabled:[color:GrayText] forced-colors:aria-disabled:line-through data-[submenu]:after:ms-auto data-[submenu]:after:block data-[submenu]:after:size-2 data-[submenu]:after:shrink-0 data-[submenu]:after:-rotate-45 data-[submenu]:after:border-r-2 data-[submenu]:after:border-b-2 data-[submenu]:after:border-current data-[submenu]:after:content-[''] [[dir=rtl]_&:not([dir=rtl]_[dir=ltr]_*)]:data-[submenu]:after:rotate-[135deg]`,
    options.class
  );
}

/**
 * Classes for a `role="separator"` element between groups of items: a one-pixel rule drawn as a
 * border, so it stays visible under forced colors. It runs to the popup's edges.
 */
export function menuSeparatorClass(options: MenuSeparatorClassOptions = {}): string {
  return cn('-mx-1 my-1 block border-0 border-t border-border', options.class);
}

/**
 * Classes for a group label: small, medium-weight muted text above the items of a `role="group"`
 * the label names through `aria-labelledby`. Not an item, so the highlight skips it.
 */
export function menuLabelClass(options: MenuLabelClassOptions = {}): string {
  return cn('block px-2 py-1.5 text-xs font-medium text-text-muted select-none', options.class);
}
