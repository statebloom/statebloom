// The horizontal application-menubar primitive: the WAI-ARIA APG "Menubar" pattern
// (https://www.w3.org/WAI/ARIA/apg/patterns/menubar/), shadcn's `Menubar`. Roving tabindex across a
// row of top-level commands, each opening its own dropdown. The dropdowns, their submenus and the
// in-level keyboard model are the shared `menu-tree.ts`, which `menu.ts` and
// `context-menu.ts` use too; this file owns the top row. Rationale for each section below is
// in packages/view/DESIGN.md.
//
// The DOM contract: one recursive shape at every depth. An item owns the `[data-menu-content]` that is
// its next element sibling; a level's items are those whose nearest `[data-menu-content]` is its own,
// so they may be grouped (`role="group"`) and deeper items never leak into a shallower level. An
// owner and its popup may be wrapped in one element for layout, which gets `role="none"` unless it
// has a role.
//
// ```html
// <sb-menubar aria-label="Application menu">
//   <button type="button" data-menubar-item>File</button>
//   <div data-menu-content>
//     <button type="button" data-menu-item>New</button>
//     <button type="button" data-menu-item>Open Recent</button>
//     <div data-menu-content><button type="button" data-menu-item>doc1.txt</button></div>
//     <button type="button" data-menu-item aria-disabled="true">Print</button>
//   </div>
//   <button type="button" data-menubar-item>Edit</button>
//   <div data-menu-content>…</div>
// </sb-menubar>
// ```
//
// The menubar-distinguishing behavior. With a menu open, the open-direction key opens the highlighted
// item's submenu if it has one, at any depth; otherwise it hops to the next top-level menu (wrapping)
// at depth 0 and does nothing deeper. The close-direction key steps out one level at depth > 0 and
// hops to the previous top-level menu at depth 0.
//
// RTL: only the inline axis inverts, read per keystroke via `resolveTextDirection(this)`, never
// cached. Roving traversal, the lateral hop and submenu open/close swap; ArrowUp/ArrowDown/Home/End
// never do. The top-level `'bottom-start'` needs no handling (floating-ui mirrors `start`); a
// submenu's placement is the physical `'right-start'` (ltr) / `'left-start'` (rtl).
//
// Disabled items: `aria-disabled`, never `disabled`, enforced by `menu-tree.ts`; they stay
// keyboard-reachable. No live region. Headless: no markup or classes, only the
// `data-state`/`data-highlighted` seams.
import { stopWaitingForParts, whenPartsArrive } from '../late-parts.js';
import { AriaDefaults } from '../aria-defaults.js';
import { defineElement, tag as resolveTag } from '../define-element.js';
import { HTMLElementBase } from '../html-element-base.js';
import { nameCheck } from '../name-check-gate.js';
import type { Dispose } from '../signals.js';
import { isMenuItemDisabled } from './menu-level.js';
import { MenuTree } from './menu-tree.js';
import { listenOutsidePointer, openedNatively } from './popover-visibility.js';

/**
 * Headless menubar element. A `[data-menubar-item]` owns the `[data-menu-content]` that immediately
 * follows it, and so does a `[data-menu-item]` inside a popup, to any depth:
 *
 * ```html
 * <sb-menubar aria-label="Document">
 *   <button type="button" data-menubar-item popovertarget="file-menu">File</button>
 *   <div id="file-menu" data-menu-content popover>
 *     <a href="/new" data-menu-item>New</a>
 *     <button type="button" data-menu-item>Open recent</button>
 *     <div data-menu-content><button type="button" data-menu-item>notes.txt</button></div>
 *   </div>
 * </sb-menubar>
 * ```
 *
 * `popovertarget` and `popover` are the browser's own, and optional: with them a menu opens before the
 * element is defined too, and stays open when it is.
 *
 * An `<sb-menu>` inside a popup is not supported: use a submenu. Development builds warn about it
 * (SB404).
 *
 * Design rationale (submenu support, the DOM contract, RTL, disabled items):
 * packages/view/DESIGN.md.
 */
export class MenubarElement extends HTMLElementBase {
  #activeTopIndex = 0;
  #tree: MenuTree | null = null;
  #disposeOutside: Dispose | null = null;
  /** The top item whose menu the pointer opened by moving onto it, until a menu opens in another way. */
  #hovered: HTMLElement | null = null;
  // This element extends `HTMLElementBase`, not `CompoundHostElement`, so it holds its own writer
  // rather than inheriting the `ariaDefaults` accessor. `AriaDefaults` attaches its
  // `ElementInternals` lazily, so constructing it here costs nothing until the first `set()`.
  readonly #ariaDefaults = new AriaDefaults(this);

  public connectedCallback(): void {
    this.#ariaDefaults.set('role', 'menubar');
    const topItems = this.#topItems();
    if (topItems.length === 0) {
      whenPartsArrive(this, () => this.connectedCallback());
      return;
    }

    // As in menu.ts: a disconnect while open (e.g. a lit-html reorder, which is a
    // disconnect+reconnect) must not leave stale open-state bookkeeping against the
    // freshly-reset-closed DOM `wire` is about to (re)produce below.
    this.#tree?.dispose();
    this.#activeTopIndex = 0;
    this.#tree = new MenuTree({
      bar: {
        click: (item) => this.#clickTopItem(item),
        hop: (direction) => this.#moveTop(this.#activeTopIndex, direction, true),
        hover: (item) => this.#onTopHover(item),
        keydown: this.#onTopKeydown,
        selector: '[data-menubar-item]',
      },
      close: (restoreFocus) => this.#closeAll(restoreFocus),
      contentSelector: '[data-menu-content]',
      focusRoot: () => this.#topItems()[this.#activeTopIndex]?.focus(),
      host: this,
      idPrefix: 'sb-menubar-content',
      itemSelector: '[data-menu-item]',
    });

    // Before `wire` closes it.
    const opened = topItems.find((item) => {
      const content = this.#tree!.ownedContent(item);
      return content !== null && openedNatively(this, content) !== null;
    });
    for (const item of topItems) {
      item.setAttribute('role', 'menuitem');
      this.#tree.wire(item);
    }
    this.#setActiveTop(0);
    nameCheck?.(this, { targets: ':scope, [role^="menuitem"]' });
    if (opened) this.#openTopItem(opened);
  }

  public disconnectedCallback(): void {
    stopWaitingForParts(this);
    this.#tree?.dispose();
    this.#tree = null;
    this.#disposeOutside?.();
    this.#disposeOutside = null;
  }

  /** The items of the row, wrapped for layout or not; those of a menubar inside a popup are its own. */
  #topItems(): HTMLElement[] {
    return Array.from(this.querySelectorAll<HTMLElement>('[data-menubar-item]')).filter((item) => {
      const popup = item.closest('[data-menu-content]');
      return !popup || !this.contains(popup);
    });
  }

  // ── Open/close ────────────────────────────────────────────────────────────────────────────────────

  #openTopMenu(index: number, edge: 'first' | 'last'): void {
    this.#hovered = null;
    const owner = this.#topItems()[index];
    const tree = this.#tree;
    if (!owner || !tree) return;
    const content = tree.ownedContent(owner);
    // The target cannot open (no menu, or disabled): the menu that was open still closes, and focus
    // lands on the target so the roving tab stop and the focused item stay the same one.
    if (!content || isMenuItemDisabled(owner)) {
      this.#closeAll(false);
      owner.focus();
      return;
    }
    tree.open(owner, 0, edge === 'last' ? tree.items(content).length - 1 : 0);
    this.#disposeOutside ??= listenOutsidePointer(
      (target) => this.contains(target),
      () => this.#closeAll(false)
    );
  }

  // Nothing to do when closed: the handler of an item has moved the focus out, which closed the menu, and
  // keeps it.
  #closeAll(focusTop: boolean): void {
    if (!this.#tree?.isOpen) return;
    this.#tree.closeFrom(0);
    this.#disposeOutside?.();
    this.#disposeOutside = null;
    if (focusTop) this.#topItems()[this.#activeTopIndex]?.focus();
  }

  /** The roving highlight's tabindex + `data-highlighted` bookkeeping for the top row: exactly one
   * top-level item is tabbable/highlighted at a time. `data-highlighted` here means "the row roving focus
   * currently sits on", the same meaning it has for items inside an open level. A submenu owner's own
   * `data-highlighted` (from the level highlight) also means "its submenu is open", since opening a submenu
   * never changes which item was highlighted in the level above it. The open look itself is keyed off
   * `data-state`. */
  #setActiveTop(index: number): void {
    const items = this.#topItems();
    this.#activeTopIndex = Math.max(0, Math.min(index, items.length - 1));
    items.forEach((item, i) => {
      const active = i === this.#activeTopIndex;
      item.setAttribute('tabindex', active ? '0' : '-1');
      item.toggleAttribute('data-highlighted', active);
    });
  }

  #moveTop(fromIndex: number, direction: 1 | -1, openMenu: boolean): void {
    const items = this.#topItems();
    const length = items.length;
    if (length === 0) return;
    const next = (((fromIndex + direction) % length) + length) % length;
    this.#setActiveTop(next);
    if (openMenu) this.#openTopMenu(next, 'first');
    else items[next]?.focus();
  }

  #moveTopTo(index: number, openMenu: boolean): void {
    const items = this.#topItems();
    if (items.length === 0) return;
    this.#setActiveTop(index);
    if (openMenu) this.#openTopMenu(this.#activeTopIndex, 'first');
    else items[this.#activeTopIndex]?.focus();
  }

  // ── Top row ───────────────────────────────────────────────────────────────────────────────────────

  /** Focus is on a bare top-level item with nothing open: the closed-menubar roving-tabindex model. */
  readonly #onTopKeydown = (
    event: KeyboardEvent,
    item: HTMLElement,
    nextKey: string,
    prevKey: string
  ): void => {
    const items = this.#topItems();
    const index = items.indexOf(item);
    if (index < 0) return;
    switch (event.key) {
      case nextKey:
        event.preventDefault();
        this.#moveTop(index, 1, false);
        break;
      case prevKey:
        event.preventDefault();
        this.#moveTop(index, -1, false);
        break;
      case 'Home':
        event.preventDefault();
        this.#moveTopTo(0, false);
        break;
      case 'End':
        event.preventDefault();
        this.#moveTopTo(items.length - 1, false);
        break;
      case 'Enter':
      case ' ':
        event.preventDefault();
        // One press acts once.
        if (event.repeat) break;
        this.#setActiveTop(index);
        // A top item with no menu is a command: run it as a click does. The tree's capture listener
        // refuses a disabled one.
        if (this.#tree?.ownedContent(item)) this.#openTopMenu(index, 'first');
        else item.click();
        break;
      case 'ArrowDown':
        event.preventDefault();
        this.#setActiveTop(index);
        this.#openTopMenu(index, 'first');
        break;
      case 'ArrowUp':
        event.preventDefault();
        this.#setActiveTop(index);
        this.#openTopMenu(index, 'last');
        break;
      default:
        break;
    }
  };

  /** Closes the menu of `item` when it is open. A pointer opens the menu of another item as it moves onto
   * it, so the click that ends this move leaves the menu open. */
  #clickTopItem(item: HTMLElement): void {
    if (item.getAttribute('aria-expanded') === 'true' && this.#hovered !== item) {
      this.#setActiveTop(this.#topItems().indexOf(item));
      this.#closeAll(true);
    } else this.#openTopItem(item);
  }

  #openTopItem(item: HTMLElement): void {
    const index = this.#topItems().indexOf(item);
    if (index < 0) return;
    this.#setActiveTop(index);
    this.#openTopMenu(index, 'first');
  }

  // Hovering a different top-level item while a menu is already open switches to it (the mouse
  // equivalent of the lateral-traversal keys). Hovering a closed menubar never opens anything or
  // steals focus, the same guard every other primitive has against mouse-driven focus theft on a
  // merely-passed-over control.
  #onTopHover(item: HTMLElement): void {
    if (!this.#tree?.isOpen) return;
    if (this.#topItems().indexOf(item) === this.#activeTopIndex) return;
    this.#openTopItem(item);
    this.#hovered = item;
  }
}

/** StateBloom's default tag for the menubar (the `sb-*` prefix, ADR-0006 §2). */
export const MENUBAR_DEFAULT_TAG = 'sb-menubar';

/**
 * Register {@link MenubarElement} under `tag` (default {@link MENUBAR_DEFAULT_TAG}). Caller-invoked and
 * tree-shake-safe (never a module-load side-effect), guarded + idempotent via `defineElement`, like
 * `defineMenu`/`defineContextMenu`/`defineCommand`.
 */
export function defineMenubar(tag: `${string}-${string}` = resolveTag('menubar')): void {
  defineElement(tag, MenubarElement);
}

// The default-prefix tag (see `accordion.ts`).
declare global {
  interface HTMLElementTagNameMap {
    'sb-menubar': MenubarElement;
  }
}
