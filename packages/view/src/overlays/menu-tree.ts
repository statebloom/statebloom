// The nested menu `MenuElement`, `ContextMenuElement` and `MenubarElement` share: the open-level
// stack, owner wiring and naming, submenu open, step-out and anchoring, the in-level keyboard model,
// and the content listeners. The elements keep what differs: the root trigger (or, for a menubar, the
// row of top items), the outside-press dismissal and how the whole tree closes. The single-level
// pieces (key intents, roving highlight, type-ahead, disabled and checkable items) are in
// `menu-level.ts`. Internal: not re-exported from `overlays/index.ts` or the package barrel.
//
// An owner is an item whose next element sibling is a content element, as in the APG menu examples; a
// wrapper around the pair gets `role="none"`. A level's items are those whose nearest content element
// is its own, so they may be grouped (`role="group"`) and deeper items never leak into a shallower
// level. Depth 0 is the root content of a menu, or a menubar's top dropdown.
//
// One listener set sits on the root content (the menubar: on its host) and the level is resolved from
// the event target; a listener per content would handle a bubbled event once per ancestor.
//
// Disabled items (`aria-disabled`) are refused at two points: `open`, which every way of opening a
// submenu goes through, and the capture-phase click listener, which always runs before the item's own
// bubble-phase listener and stops the click there.
//
// An item of a popup that opened is highlighted at once and focused {@link FOCUS_DELAY_MS} later; until
// then its owner has the focus. A key pressed in between acts on the highlighted item (#465).
//
// Every open level is a layer of `dismissable-layers.ts`, so Escape steps out of the deepest one unless
// something opened after it.
import { AnchorController, type Placement } from '../anchor-controller.js';
import { hasCommandModifier } from '../modifier-keys.js';
import { resolveTextDirection } from '../text-direction.js';
import type { Dispose } from '../signals.js';
import { TypeAhead } from '../type-ahead.js';
import { answerEscape, hasFocusIn, openLayer } from './dismissable-layers.js';
import {
  applyRovingHighlight,
  ensureMenuItemRole,
  isCheckableMenuItem,
  isMenuItemDisabled,
  menuKeyIntent,
} from './menu-level.js';
import { isPointerAction } from './pointer-highlight.js';
import { initPopoverContent, nameFromTrigger, setPopoverVisible } from './popover-visibility.js';

/** The row of top items above a menubar's dropdowns. Its items are owners outside any content. */
export interface MenuBar {
  /** A top item that owns a menu was clicked. */
  readonly click: (item: HTMLElement) => void;
  /** The next- or previous-menu key on a depth 0 level with no submenu to open. */
  readonly hop: (direction: 1 | -1) => void;
  /** The pointer moved over a top item, or pressed it. */
  readonly hover: (item: HTMLElement) => void;
  /** A key press outside every content, i.e. on a top item. */
  readonly keydown: (
    event: KeyboardEvent,
    target: HTMLElement,
    nextKey: string,
    prevKey: string
  ) => void;
  /** Selector matching the top items. */
  readonly selector: string;
}

/** Tell assistive technology and stylesheets (ADR-0008) whether the menu `opener` opens is open. */
export function setOpenerState(opener: HTMLElement, open: boolean): void {
  opener.setAttribute('aria-expanded', String(open));
  opener.setAttribute('data-state', open ? 'open' : 'closed');
}

/** Whether `element` has the focus, also inside a shadow root. */
const hasFocus = (element: HTMLElement): boolean =>
  (element.getRootNode() as Document | ShadowRoot).activeElement === element;

export interface MenuTreeOptions {
  /** A menubar's top row; listeners then sit on `host`. */
  readonly bar?: MenuBar;
  /** Close the whole tree, if it is open; `restoreFocus` returns focus to the trigger or top item. */
  readonly close: (restoreFocus: boolean) => void;
  /** Selector matching a popup, at every depth. */
  readonly contentSelector: string;
  /** Move focus to the trigger or top item without closing; run before a leaf item's own handler. */
  readonly focusRoot: () => void;
  /** The element, whose text direction picks the submenu keys and side. */
  readonly host: HTMLElement;
  /** Prefix of the id given to a submenu content that has none. */
  readonly idPrefix: string;
  /** Selector matching an item inside a popup. */
  readonly itemSelector: string;
  /** A dropdown's or context menu's root popup. The element shows, hides and anchors it. */
  readonly root?: HTMLElement;
}

/**
 * How long the focus waits on the owner of a popup that opened, in ms. VoiceOver with Safari says the
 * owner again about 110 ms after its popup appears, whether or not `aria-expanded` changed, and cuts off
 * an item that has the focus by then: after 100 ms it was never heard, after 200 ms always (#465).
 */
const FOCUS_DELAY_MS = 200;

/** The same after a move to the next menu of a menubar. One popup closes and another opens, VoiceOver
 * says both owners again, and 200 ms were too short in 2 of 10 tries. */
const HOP_FOCUS_DELAY_MS = 400;

/** One currently open popup owned by an item: a submenu, or a menubar's top dropdown. */
interface OpenLevel {
  readonly anchor: AnchorController;
  readonly content: HTMLElement;
  readonly disposeLayer: Dispose;
  readonly owner: HTMLElement;
}

export class MenuTree {
  readonly #options: MenuTreeOptions;
  readonly #listenOn: HTMLElement;
  readonly #eventSelector: string;
  /** Indexed by depth; a rooted tree leaves depth 0, its root popup, empty. */
  readonly #open: OpenLevel[] = [];
  /** While the root popup is open. */
  #disposeRootLayer: Dispose | null = null;
  readonly #typeAhead = new TypeAhead();
  /** The highlighted item of the popup that opened last, while `owner` still has the focus. */
  #waiting: {
    readonly item: HTMLElement;
    readonly owner: HTMLElement;
    readonly timer: ReturnType<typeof setTimeout>;
  } | null = null;

  /** Wires the root popup's items and their submenus, and adds the listeners. */
  public constructor(options: MenuTreeOptions) {
    const { bar, host, itemSelector, root } = options;
    this.#options = options;
    this.#listenOn = root ?? host;
    this.#eventSelector = bar ? `${itemSelector}, ${bar.selector}` : itemSelector;
    if (root) this.#wireLevel(root);
    this.#listenOn.addEventListener('keydown', this.#onKeydown);
    // Capture before bubble, both registered before the caller's own item click handlers are reached.
    this.#listenOn.addEventListener('click', this.#onClickCapture, true);
    this.#listenOn.addEventListener('click', this.#onClick);
    this.#listenOn.addEventListener('pointermove', this.#onPointer);
    this.#listenOn.addEventListener('pointerdown', this.#onPointer);
    this.#listenOn.addEventListener('mousedown', this.#onMouseDown);
    host.addEventListener('focusout', this.#onFocusout);
  }

  /** Whether any popup owned by an item is open. */
  public get isOpen(): boolean {
    return this.#open.length > 0;
  }

  /** Removes the listeners and forgets the open levels without hiding them: a reconnect resets the
   * DOM. */
  public dispose(): void {
    this.#listenOn.removeEventListener('keydown', this.#onKeydown);
    this.#listenOn.removeEventListener('click', this.#onClickCapture, true);
    this.#listenOn.removeEventListener('click', this.#onClick);
    this.#listenOn.removeEventListener('pointermove', this.#onPointer);
    this.#listenOn.removeEventListener('pointerdown', this.#onPointer);
    this.#listenOn.removeEventListener('mousedown', this.#onMouseDown);
    this.#options.host.removeEventListener('focusout', this.#onFocusout);
    this.#stopWaiting();
    this.#closeRootLayer();
    this.#open.forEach((level) => {
      level.anchor.stop();
      level.disposeLayer();
    });
    this.#open.length = 0;
  }

  /** The level's items, in order. */
  public items(content: HTMLElement): HTMLElement[] {
    const { contentSelector, itemSelector } = this.#options;
    return Array.from(content.querySelectorAll<HTMLElement>(itemSelector)).filter(
      (item) => item.closest(contentSelector) === content
    );
  }

  /** The popup `item` owns, when it is an owner. */
  public ownedContent(item: HTMLElement): HTMLElement | null {
    const next = item.nextElementSibling;
    return next?.matches(this.#options.contentSelector) ? (next as HTMLElement) : null;
  }

  /** Mark `owner` as owning its popup, reset that popup to closed and name it after `owner`, and wire
   * what is inside it. Does nothing for a leaf item. */
  public wire(owner: HTMLElement): void {
    const content = this.ownedContent(owner);
    if (!content) return;
    // The browser would toggle the popup a second time.
    owner.removeAttribute('popovertarget');
    owner.setAttribute('aria-haspopup', 'menu');
    const { bar } = this.#options;
    owner.toggleAttribute('data-submenu', !bar || !owner.matches(bar.selector));
    setOpenerState(owner, false);
    const id = initPopoverContent(content, this.#options.idPrefix, { role: 'menu' });
    owner.setAttribute('aria-controls', id);
    nameFromTrigger(content, owner);
    // A layout wrapper (an `<li>`) must not come between the item and its menu. Without one the parent
    // is that menu or the menubar, which has its role by now.
    const parent = owner.parentElement;
    if (parent && !parent.hasAttribute('role')) parent.setAttribute('role', 'none');
    this.#wireLevel(content);
  }

  /** Highlight `focusIndex` in the root popup, wiring items rendered since connect. The element has
   * already shown it. */
  public openRoot(focusIndex: number): void {
    const { root } = this.#options;
    if (!root) return;
    this.closeFrom(0);
    this.#disposeRootLayer = openLayer((event) => this.#answerEscape(event, 0));
    this.#typeAhead.reset();
    this.#wireLevel(root);
    applyRovingHighlight(this.items(root), focusIndex);
  }

  /** Open `owner`'s popup as level `depth`, closing anything already open at `depth` or deeper, and
   * highlight `focusIndex` in it; the focus follows ({@link FOCUS_DELAY_MS}). A disabled owner does not
   * open. */
  public open(owner: HTMLElement, depth: number, focusIndex: number): void {
    const content = this.ownedContent(owner);
    if (!content || isMenuItemDisabled(owner)) return;
    this.closeFrom(depth);
    this.#typeAhead.reset();
    // Also wires an owner rendered since connect.
    this.wire(owner);
    setOpenerState(owner, true);
    setPopoverVisible(content, true);
    const anchor = new AnchorController(null, {
      floating: () => content,
      // A top dropdown is 'bottom-start', whose 'start' floating-ui mirrors under rtl. A submenu's
      // side is physical and floating-ui does not swap it.
      placement: (): Placement =>
        depth === 0
          ? 'bottom-start'
          : resolveTextDirection(this.#options.host) === 'rtl'
            ? 'left-start'
            : 'right-start',
      reference: () => owner,
    });
    anchor.start();
    const disposeLayer = openLayer((event) => this.#answerEscape(event, depth));
    this.#open[depth] = { anchor, content, disposeLayer, owner };
    const item = applyRovingHighlight(this.items(content), focusIndex, false);
    if (!item) return;
    // The focus may be in the popup that has just closed, or nowhere after a press in Safari.
    const hop = !hasFocus(owner);
    if (hop) owner.focus();
    const timer = setTimeout(
      () => {
        if (hasFocus(owner)) item.focus();
        this.#waiting = null;
      },
      hop ? HOP_FOCUS_DELAY_MS : FOCUS_DELAY_MS
    );
    this.#waiting = { item, owner, timer };
  }

  #stopWaiting(): void {
    clearTimeout(this.#waiting?.timer);
    this.#waiting = null;
  }

  /** Gives the focus to the item that waits for it, and returns that item. */
  #focusWaiting(): HTMLElement | undefined {
    const item = this.#waiting?.item;
    this.#stopWaiting();
    item?.focus();
    return item;
  }

  /** Close every open level from `depth` down, deepest first. Does not move focus. */
  public closeFrom(depth: number): void {
    this.#stopWaiting();
    for (let d = this.#open.length - 1; d >= depth; d -= 1) {
      const level = this.#open[d];
      if (!level) continue;
      setOpenerState(level.owner, false);
      setPopoverVisible(level.content, false);
      level.anchor.stop();
      level.disposeLayer();
    }
    this.#open.length = Math.min(this.#open.length, depth);
    if (depth === 0) this.#closeRootLayer();
  }

  #closeRootLayer(): void {
    this.#disposeRootLayer?.();
    this.#disposeRootLayer = null;
  }

  /** Escape for the open level `depth`: steps out of a submenu, or closes the menu. */
  #answerEscape(event: KeyboardEvent, depth: number): boolean {
    const { close, host } = this.#options;
    if (hasCommandModifier(event) || !hasFocusIn(host, host)) return false;
    if (depth > 0) this.#stepOut(depth);
    else close(true);
    return true;
  }

  /** Close submenu level `depth` and put focus back on the item that owns it. */
  #stepOut(depth: number): void {
    const owner = this.#open[depth]?.owner;
    this.closeFrom(depth);
    owner?.focus();
  }

  #wireLevel(content: HTMLElement): void {
    for (const item of this.items(content)) {
      ensureMenuItemRole(item);
      item.setAttribute('tabindex', '-1');
      this.wire(item);
    }
  }

  /** The depth of an open popup, or -1. */
  #depthOf(content: HTMLElement): number {
    if (content === this.#options.root) return 0;
    return this.#open.findIndex((level) => level?.content === content);
  }

  /** The depth of the open popup `item` is in, or -1: an item of another menu nested inside a popup
   * is that menu's to act on, though its events bubble through this one. */
  #itemDepth(item: HTMLElement): number {
    const content = item.closest<HTMLElement>(this.#options.contentSelector);
    return content ? this.#depthOf(content) : -1;
  }

  // The focus going to something outside the element (F6 to a toast, a script) closes the menus, which
  // would stay over the page out of reach of the keys. It stays where it went. Focus going to nothing or
  // to an element around this one keeps them open, as in `popover.ts`.
  readonly #onFocusout = (event: FocusEvent): void => {
    const { close, host } = this.#options;
    const next = event.relatedTarget as Node | null;
    if (next && !next.contains(host) && !host.contains(next)) close(false);
  };

  // ── Keyboard ──────────────────────────────────────────────────────────────────────────────────────

  readonly #onKeydown = (event: KeyboardEvent): void => {
    // A control inside a popup that used the key has acted on it.
    if (event.defaultPrevented) return;
    // Option+Tab moves focus in Safari, so Tab still closes the menus.
    if (event.key !== 'Tab' && hasCommandModifier(event)) return;
    // Here and not only on `document`, so that an open menu gets the key before the elements around it.
    if (event.key === 'Escape') {
      answerEscape(event);
      return;
    }
    const { bar, contentSelector, host } = this.#options;
    const target = this.#focusWaiting() ?? (event.target as HTMLElement);
    // Only the inline axis inverts, resolved per keystroke and never cached, so a runtime `dir` flip
    // takes effect immediately.
    const rtl = resolveTextDirection(host) === 'rtl';
    const nextKey = rtl ? 'ArrowLeft' : 'ArrowRight';
    const prevKey = rtl ? 'ArrowRight' : 'ArrowLeft';
    const content = target.closest<HTMLElement>(contentSelector);
    if (!content) {
      bar?.keydown(event, target, nextKey, prevKey);
      return;
    }
    const depth = this.#depthOf(content);
    if (depth < 0) return;
    const items = this.items(content);
    if (items.length === 0) return;
    const current = items.findIndex((item) => item.getAttribute('tabindex') === '0');
    const item = items[current];

    switch (event.key) {
      case nextKey:
        if (item && !isMenuItemDisabled(item) && this.ownedContent(item)) {
          event.preventDefault();
          this.open(item, depth + 1, 0);
        } else if (depth > 0) {
          event.preventDefault();
        } else if (bar) {
          event.preventDefault();
          bar.hop(1);
        }
        return;
      case prevKey:
        if (depth > 0) {
          event.preventDefault();
          this.#stepOut(depth);
        } else if (bar) {
          event.preventDefault();
          bar.hop(-1);
        }
        return;
      default:
        break;
    }

    const intent = menuKeyIntent(event.key, current, items.length);
    if (!intent) {
      const index = this.#typeAhead.match(event, items, current);
      if (index !== null) {
        event.preventDefault();
        applyRovingHighlight(items, index);
      }
      return;
    }
    // Tab keeps its default: closing synchronously restores focus to the trigger before the browser
    // computes Tab's target, so focus moves on from there and the tree behaves as one Tab stop.
    if (event.key !== 'Tab') event.preventDefault();
    switch (intent.kind) {
      case 'move':
        applyRovingHighlight(items, intent.index);
        break;
      case 'activate':
        // One press acts once: a held key would run an item of the menu it has just opened.
        if (event.repeat || !item || isMenuItemDisabled(item)) break;
        if (this.ownedContent(item)) this.open(item, depth + 1, 0);
        else item.click();
        break;
      case 'close':
        this.#options.close(intent.restoreFocus);
        break;
    }
  };

  // ── Pointer ───────────────────────────────────────────────────────────────────────────────────────

  #itemOf(event: Event): HTMLElement | null {
    return (event.target as HTMLElement).closest<HTMLElement>(this.#eventSelector);
  }

  readonly #onClickCapture = (event: MouseEvent): void => {
    const item = this.#itemOf(event);
    if (!item) return;
    if (isMenuItemDisabled(item)) {
      event.stopPropagation();
      // A link.
      event.preventDefault();
      return;
    }
    // Capture runs before the item's own click handler. An item handler that opens a modal makes the
    // overlay record `document.activeElement` as its focus-restore target; at that moment it is this
    // roving-focused item, which is hidden the instant the menu closes right after, so focus would be
    // lost to <body> when the modal is dismissed. Moving focus to the trigger first (the menu stays
    // open, so the handler still runs against a visible menu) gives it a surviving target.
    // A checkable item keeps the menu open, so focus stays on it.
    const { bar, focusRoot } = this.#options;
    if (this.ownedContent(item) || isCheckableMenuItem(item)) return;
    if ((bar && item.matches(bar.selector)) || this.#itemDepth(item) >= 0) focusRoot();
  };

  readonly #onClick = (event: MouseEvent): void => {
    const item = this.#itemOf(event);
    if (!item || isMenuItemDisabled(item)) return;
    const { bar, close } = this.#options;
    const isTopItem = bar && item.matches(bar.selector);
    const depth = isTopItem ? -1 : this.#itemDepth(item);
    if (!isTopItem && depth < 0) return;
    if (this.ownedContent(item)) {
      if (isTopItem) bar.click(item);
      else this.open(item, depth + 1, 0);
      return;
    }
    // A checkbox or radio item keeps the menu open. Any other leaf item closes the whole tree.
    if (!isCheckableMenuItem(item)) close(true);
  };

  // A press on a separator, a label or padding would move focus to <body>, where the menu keys do not
  // reach. Anything focusable up to the popup keeps its press; the composed path also sees a control
  // in a shadow root. A menu nested in the popup acts on its own.
  readonly #onMouseDown = (event: MouseEvent): void => {
    const content = (event.target as HTMLElement).closest<HTMLElement>(
      this.#options.contentSelector
    );
    if (!content || this.#depthOf(content) < 0) return;
    for (const node of event.composedPath() as HTMLElement[]) {
      if (node === content) break;
      if (node.tabIndex >= 0 || node.isContentEditable || node.matches?.('[tabindex]')) return;
    }
    event.preventDefault();
  };

  // APG: the highlight follows the pointer, moving the roving tabindex and focus with it so keyboard
  // navigation continues from the hovered row. Hovering never opens a submenu. A row that scrolls or
  // opens under a resting pointer is not hovered (`pointer-highlight.ts`).
  readonly #onPointer = (event: PointerEvent): void => {
    const item = isPointerAction(event) ? this.#itemOf(event) : null;
    if (!item) return;
    const { bar, contentSelector } = this.#options;
    if (bar && item.matches(bar.selector)) {
      bar.hover(item);
      return;
    }
    const content = item.closest<HTMLElement>(contentSelector);
    if (!content || this.#depthOf(content) < 0 || item.getAttribute('tabindex') === '0') return;
    const items = this.items(content);
    const index = items.indexOf(item);
    if (index < 0) return;
    this.#stopWaiting();
    applyRovingHighlight(items, index);
  };
}
