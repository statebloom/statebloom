// The single-level menu behavior `MenuElement`, `ContextMenuElement` and `MenubarElement` share
// through `menu-tree.ts`: the in-level keyboard model, the roving highlight and the `aria-disabled`
// and checkable-item checks. Type-ahead is `../type-ahead.ts`.
// Internal: not re-exported from `overlays/index.ts` or the package barrel.
//
// Disabled items use `aria-disabled`, never the native `disabled` attribute: these are role-based,
// non-native controls. `menu-tree.ts` never activates one; it stays in the roving sequence
// (highlightable, focusable, announced): WAI-ARIA APG permits keeping it navigable so its existence
// stays discoverable.
//
// Checkable items. An item the caller marks `role="menuitemcheckbox"` or `role="menuitemradio"` keeps
// that role (every other item is given `menuitem`), and activating it runs the caller's handler
// without closing the menu or moving focus, so a "Show grid" toggle or a "Sort by" radio set can be
// changed more than once per opening (APG Menu: checkable items do not dismiss). `aria-checked` is
// the caller's to keep current, the same way a disabled item's `aria-disabled` is.
import { scrollActiveIntoView } from './list-active-index.js';

/** What a key press inside an open menu level asks for. `null`: not a menu key (or no items). */
export type MenuKeyIntent =
  | { readonly kind: 'activate' }
  | { readonly kind: 'close'; readonly restoreFocus: boolean }
  | { readonly index: number; readonly kind: 'move' }
  | null;

/**
 * The in-level menu keyboard model (WAI-ARIA APG Menu): ArrowUp/Down move the highlight, clamped at
 * both ends; Home/End jump to the first/last item; Enter/Space activate; Tab closes and restores focus
 * (a menu is one interaction context, so Tab leaves it rather than moving through it). Escape is not
 * here: it goes to the layer that opened last (`dismissable-layers.ts`).
 * `current` is the highlighted index, or -1 when nothing is highlighted.
 */
export function menuKeyIntent(key: string, current: number, count: number): MenuKeyIntent {
  if (count === 0) return null;
  switch (key) {
    case 'ArrowDown':
      return { index: Math.min(current + 1, count - 1), kind: 'move' };
    case 'ArrowUp':
      return { index: Math.max(current - 1, 0), kind: 'move' };
    case 'Home':
      return { index: 0, kind: 'move' };
    case 'End':
      return { index: count - 1, kind: 'move' };
    case 'Enter':
    case ' ':
      return { kind: 'activate' };
    case 'Tab':
      return { kind: 'close', restoreFocus: true };
    default:
      return null;
  }
}

/** True for an item the caller marked `role="menuitemcheckbox"` or `role="menuitemradio"`; see the
 * module header on checkable items. */
export function isCheckableMenuItem(item: HTMLElement): boolean {
  const role = item.getAttribute('role');
  return role === 'menuitemcheckbox' || role === 'menuitemradio';
}

/** Give `item` its `menuitem` role, unless the caller already made it a checkbox or radio item. */
export function ensureMenuItemRole(item: HTMLElement): void {
  if (!isCheckableMenuItem(item)) item.setAttribute('role', 'menuitem');
}

/** True when the item is flagged `aria-disabled="true"`; see the module header on disabled items. */
export function isMenuItemDisabled(item: HTMLElement): boolean {
  return item.getAttribute('aria-disabled') === 'true';
}

/** Move the roving highlight to `index` (clamped): that item becomes the single tabbable item and
 * carries `data-highlighted` (ADR-0008 boolean seam); every other item is un-highlighted. It takes the
 * focus too, unless `focus` is false. Returns the item. */
export function applyRovingHighlight(
  items: readonly HTMLElement[],
  index: number,
  focus = true
): HTMLElement | undefined {
  const next = Math.max(0, Math.min(index, items.length - 1));
  items.forEach((item, i) => {
    const active = i === next;
    // Items rendered after connect (a conditional `${can ? html`…` : nothing}`) were never wired by
    // `connectedCallback`; the highlight runs on every open, so it is the one place that sees them all.
    if (!item.hasAttribute('role')) item.setAttribute('role', 'menuitem');
    item.setAttribute('tabindex', active ? '0' : '-1');
    item.toggleAttribute('data-highlighted', active);
  });
  const item = items[next];
  if (!item) return undefined;
  if (focus) item.focus();
  // Firefox does not scroll to a focused item that is already partly in view.
  scrollActiveIntoView(item);
  return item;
}
