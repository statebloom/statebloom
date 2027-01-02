// A list whose items the user can move: `<sb-reorder-list>` and `reorderList(options, ...children)`, around
// the author's own `<ul>` or `<ol>`. Entry point `@statebloom/view/reorder-list`.
//
// Each item gets a button, its handle, that opens a menu: move up, down, to the top, to the bottom. Alt with
// the up or down arrow does the same on the handle, and a pointer drags the item by it. The element reports a move and never moves a node: the
// application shows its items in the new order (ADR-0041 §4).
//
// Rules:
//   - The author's nodes stay as they are. The element adds one button at the end of each item, or, where the
//     author wrote buttons with `data-reorder-list-handle`, classes and ARIA attributes on those.
//   - `reorder.ts` holds the moves the application has not shown yet. A move counts from the order with
//     those in it, which is also what is announced.
//   - Focus stays on the handle of its item, whatever the framework does to the nodes: one that moves the
//     `<li>` drops the focus, and one that rewrites the `<li>`s in place leaves it on another item.
//   - One menu for the whole list, built when it is first opened. Its behavior is `menu-tree.ts`, the one of
//     `<sb-menu>`.
//   - A move that `commit` could not store is marked once the page does not show it: the item slides back
//     and is tinted (`reorder-pointer.ts`). A cancelled `item-move` is a refusal, not a failed save.
//   - There is no mode in which the keyboard lifts an item: every key press is a complete move.
//   - Dragging is `reorder-pointer.ts`. A drop is a move like any other.
//
// Reasoning: packages/view/DESIGN.md, `reorder-list.ts`.
import { AnchorController } from './anchor-controller.js';
import { announce, mountAnnouncer } from './announcer.js';
import { defineElement, tag as resolveTag } from './define-element.js';
import { eventType } from './define-view.js';
import { declaredElement } from './declared-element.js';
import { declareElement, type FactoryOptions } from './element-declaration.js';
import type { Additions } from './element-additions.js';
import { elementFactory } from './element-factory.js';
import { messageSource, type MessageSource, type ReorderListMessages } from './messages.js';
import { hasCommandModifier } from './modifier-keys.js';
import { MenuTree, setOpenerState } from './overlays/menu-tree.js';
import {
  initPopoverContent,
  listenOutsidePointer,
  nameFromTrigger,
  setPopoverVisible,
} from './overlays/popover-visibility.js';
import { ReorderPointer } from './reorder-pointer.js';
import {
  dropEarlierMove,
  moveItem,
  positionAfter,
  showing,
  showOrder,
  type Move,
  type MoveDirection,
} from './reorder.js';
import { shortcutAria, shortcutText } from './shortcuts.js';
import type { Dispose } from './signals.js';
import { html, nothing, type TemplateResult } from 'lit-html';

const reorderListText: MessageSource<ReorderListMessages> = /* @__PURE__ */ messageSource({
  reorderList: {
    handle: (item) => `Reorder ${item}`,
    moveDown: 'Move down',
    moveToBottom: 'Move to bottom',
    moveToTop: 'Move to top',
    moveUp: 'Move up',
    moved: (item, position, count) => `${item}, moved to position ${position} of ${count}`,
    notMoved: (item, position, count) =>
      `${item} could not be moved. It is at position ${position} of ${count}`,
    position: (item, position, count) => `${item}, position ${position} of ${count}`,
  },
});

/**
 * Detail of the `item-move` event of `<sb-reorder-list>`: the item `id` goes from position `from` to
 * position `to`, both from 0, and comes between the items `previousId` and `nextId`. `null` means that there is
 * none: the item is the first or the last.
 */
export type ReorderListItemMoveDetail = Move;

/** What `<sb-reorder-list>` takes. Its child is the list. */
export const reorderListDeclaration = /* @__PURE__ */ declareElement({
  children: 'content',
  display: 'sb:block',
  events: {
    /** The user moved an item. Show the items in the new order, or cancel the event to refuse the move. */
    'item-move': eventType<ReorderListItemMoveDetail>({ cancelable: true }),
  },
  messages: reorderListText,
  names: '[data-reorder-list-handle]',
  properties: {
    /**
     * Stores a move. It runs after `item-move`, unless that was cancelled. When it throws or rejects, the move
     * is undone, the user is told, and the item is tinted once the page does not show the move. Show the items
     * in their new order yourself: a promise that resolves does not do it. It runs for each move at once, also while an earlier one is pending.
     */
    commit: undefined as ((move: ReorderListItemMoveDetail) => Promise<void> | void) | undefined,
    /**
     * What an item is called in the name of its handle and in announcements. Default: the text of the item
     * without its controls, or its position when it has no text.
     */
    itemLabel: undefined as ((id: string) => string) | undefined,
  },
});

/** Options for `reorderList()`. */
export type ReorderListOptions = FactoryOptions<typeof reorderListDeclaration>;

const ITEM = 'data-reorder-list-item';
const HANDLE = 'data-reorder-list-handle';
const UP = 'alt+ArrowUp';
const DOWN = 'alt+ArrowDown';

// Two columns of dots, drawn with borders, which forced colors keep.
const handleClasses =
  "sb:inline-flex sb:size-[max(var(--sb-control-sm,2rem),var(--sb-target-min,24px))] sb:shrink-0 sb:cursor-grab sb:items-center sb:justify-center sb:rounded-control sb:border-0 sb:bg-transparent sb:p-0 sb:text-text-muted sb:transition-colors sb:duration-fast sb:ease-standard sb:hover:bg-surface-muted sb:hover:text-app-fg sb:active:translate-y-px sb:active:bg-surface-muted sb:data-[state=open]:bg-surface-muted sb:focus-visible:outline-hidden sb:focus-visible:ring-focus sb:focus-visible:ring-focus-ring sb:print:hidden sb:before:box-border sb:before:block sb:before:h-4 sb:before:w-2.5 sb:before:border-0 sb:before:border-x-3 sb:before:border-dotted sb:before:border-current sb:before:content-['']".split(
    ' '
  );
/** What a drag depends on. It is no class, since a handle with content of the author's gets none. */
const handleStyle = [
  ['touch-action', 'none'],
  ['user-select', 'none'],
  ['-webkit-user-select', 'none'],
  ['-webkit-touch-callout', 'none'],
] as const;
const ownHandleClasses = ['sb:absolute', 'sb:end-0', 'sb:inset-y-0', 'sb:my-auto'];

// The item makes room for a handle of ours and keeps its `display`, which draws the number of an `<ol>`. One
// line of text is at the middle of the handle.
const ownLayoutClass =
  'sb:[&>*>[data-reorder-list-item]]:relative sb:[&>*>[data-reorder-list-item]]:pe-[calc(max(var(--sb-control-sm,2rem),var(--sb-target-min,24px))+var(--spacing,0.25rem)*2)] sb:[&>*>[data-reorder-list-item]]:py-[calc((max(var(--sb-control-sm,2rem),var(--sb-target-min,24px))-1lh)/2)]';

const menuClass =
  'sb:m-0 sb:min-w-40 sb:rounded-control sb:border sb:border-border sb:bg-surface sb:p-1 sb:text-sm sb:font-normal sb:text-app-fg sb:shadow-overlay';
const menuItemClass =
  'sb:flex sb:w-full sb:min-w-0 sb:min-h-[var(--sb-target-min,24px)] sb:cursor-default sb:items-center sb:gap-2 sb:rounded-[calc(var(--sb-radius-md)-4px)] sb:border-0 sb:bg-transparent sb:px-2 sb:py-1.5 sb:text-start sb:font-[family-name:inherit] sb:text-sm sb:font-normal sb:text-app-fg sb:outline-none sb:transition-colors sb:duration-fast sb:ease-standard sb:select-none sb:data-[highlighted]:bg-accent-soft sb:data-[highlighted]:text-accent-soft-text sb:data-[highlighted]:outline-solid sb:data-[highlighted]:outline-1 sb:data-[highlighted]:-outline-offset-1 sb:data-[highlighted]:outline-focus-ring sb:forced-colors:data-[highlighted]:outline-solid sb:forced-colors:data-[highlighted]:outline-2 sb:forced-colors:data-[highlighted]:-outline-offset-2 sb:data-[disabled]:cursor-not-allowed sb:data-[disabled]:text-text-muted sb:data-[disabled]:data-[highlighted]:bg-surface-muted sb:data-[disabled]:data-[highlighted]:text-text-muted sb:forced-colors:data-[disabled]:[color:GrayText] sb:forced-colors:data-[disabled]:line-through';

/** What of an item is not its name: its controls and what is hidden. */
const NOT_NAME =
  'button, input, select, textarea, script, style, template, [hidden], [aria-hidden="true"]';

/** While a key is held, how long it has to rest before the position is announced, in ms. */
const KEY_REST_MS = 150;

/** The handles made here, also one in an item that came from another list. */
const made = new WeakSet<Element>();
/** The name given to each handle, to tell it from one the author wrote. */
const given = new WeakMap<Element, string>();

interface Row {
  readonly handle: HTMLElement | null;
  readonly item: HTMLElement;
  readonly text: string;
}

/** Whether `order` has the item of `move` where the move put it: beside either of its two neighbors, so
 * that an item that came or went meanwhile changes nothing. */
function isAt(order: readonly string[], { id, nextId, previousId }: Move): boolean {
  const at = order.indexOf(id);
  return at >= 0 && ((order[at - 1] ?? null) === previousId || (order[at + 1] ?? null) === nextId);
}

/** The text of `node` as it reads, without its controls. */
function textOf(node: Node): string {
  let text = '';
  for (const child of node.childNodes) {
    if (child.nodeType === Node.TEXT_NODE) text += child.nodeValue;
    else if (child.nodeType === Node.ELEMENT_NODE && !(child as Element).matches(NOT_NAME)) {
      text += ` ${textOf(child)} `;
    }
  }
  return text;
}

/** The handle in `item`, and not one of a list inside it. */
function handleIn(item: Element): HTMLElement | null {
  for (const handle of item.querySelectorAll<HTMLElement>(`[${HANDLE}]`)) {
    if (handle.closest(`[${ITEM}]`) === item) return handle;
  }
  return null;
}

/**
 * `<sb-reorder-list>`: your own list, with items the user can drag, or move by a menu and by the keyboard. Give each
 * `<li>` its id in `data-reorder-list-item`:
 *
 * ```html
 * <sb-reorder-list>
 *   <ul aria-label="Tasks">
 *     <li data-reorder-list-item="t1">Write the text</li>
 *     <li data-reorder-list-item="t2">Draw the pictures</li>
 *   </ul>
 * </sb-reorder-list>
 * ```
 *
 * The element fires `item-move` and the page shows the new order. An `<li>` without the attribute stays where
 * it is and does not count. To place the handle yourself, write an empty
 * `<button type="button" data-reorder-list-handle hidden></button>` in every item. The element takes `hidden`
 * off, so without scripts the list has no button that does nothing.
 */
export class ReorderListElement extends /* @__PURE__ */ declaredElement(reorderListDeclaration) {
  #rows = new Map<string, Row>();
  #order = showing([]);
  /** The last move of each item, while its `commit` is pending. */
  readonly #last = new Map<string, Move>();
  /** Those of them that the page has shown. */
  readonly #seen = new WeakSet<Move>();
  /** The failed move of each item that the page still shows. */
  readonly #failed = new Map<string, Move>();
  /** Whether the handles are made here, and not written by the author. */
  #own = true;
  #observer: MutationObserver | undefined;
  /** What the names were last made from. */
  #named: readonly unknown[] = [];
  /** The item whose handle has the focus. */
  #focused: string | null = null;
  /** The item to keep in view until its move is shown. */
  #followed: string | null = null;
  #blurred: ReturnType<typeof setTimeout> | undefined;
  #spoken: ReturnType<typeof setTimeout> | undefined;
  /** The item whose menu is open. */
  #opened: string | null = null;
  #menu: HTMLElement | null = null;
  #tree: MenuTree | undefined;
  #disposeOutside: Dispose | undefined;
  readonly #anchor = new AnchorController(null, {
    floating: () => this.#menu,
    placement: () => (this.#own ? 'bottom-end' : 'bottom-start'),
    reference: () => this.#handle(this.#opened),
  });
  readonly #pointer = new ReorderPointer(this, {
    catchUp: () => this.#catchUp(),
    dropped: (id, beside, isAfter) => this.#drop(id, beside, isAfter),
    idOf: (row) => row.getAttribute(ITEM) ?? undefined,
    list: () => this.#list,
    toggled: (isDragging) => {
      if (isDragging) {
        this.#close(true);
        mountAnnouncer();
      }
      this.requestUpdate();
    },
  });

  public constructor() {
    super();
    this.addEventListener('click', this.#clicked);
    this.addEventListener('keydown', this.#pressed);
    this.addEventListener('pointerdown', this.#grabbed);
    this.addEventListener('focusin', this.#focusCame);
    this.addEventListener('focusout', this.#focusWent);
  }

  protected override decorateTag(): Additions {
    return {
      attributes: { 'data-testid': this.testId },
      // The element has the pointer during a drag, and so its cursor.
      class: `${this.#own ? ownLayoutClass : ''} ${this.#pointer.isDragging ? 'sb:cursor-grabbing' : ''}`,
    };
  }

  protected override template(): unknown {
    const id = this.#opened;
    // The menu stays once it was open: its listeners are on it.
    if (id === null && this.#menu === null) return nothing;
    const { text } = this;
    const { projected } = this.#order;
    const position = id === null ? 0 : projected.indexOf(id);
    const isFirst = position <= 0;
    const isLast = position === projected.length - 1;
    const choice = (
      direction: MoveDirection,
      label: string,
      disabled: boolean,
      keys?: string
    ): TemplateResult =>
      html`<button
        type="button"
        class=${menuItemClass}
        aria-disabled=${disabled ? 'true' : nothing}
        aria-keyshortcuts=${(keys === undefined ? undefined : shortcutAria(keys)) ?? nothing}
        ?data-disabled=${disabled}
        data-menu-item
        @click=${() => this.#move(this.#opened!, direction)}
      >
        <span class="sb:grow">${label}</span>
        ${
          keys === undefined
            ? nothing
            : html`<span class="sb:text-xs sb:text-text-muted" aria-hidden="true" dir="ltr"
                >${shortcutText(keys)}</span
              >`
        }
      </button>`;
    return html`<div class=${menuClass} data-menu-content data-reorder-list-menu>
      ${choice('up', text.moveUp, isFirst, UP)} ${choice('down', text.moveDown, isLast, DOWN)}
      ${choice('top', text.moveToTop, isFirst)} ${choice('bottom', text.moveToBottom, isLast)}
    </div>`;
  }

  protected override updated(): void {
    this.#observer ??= new MutationObserver((records) => this.#changed(records));
    this.#observer.observe(this, {
      attributeFilter: [ITEM, 'class'],
      characterData: true,
      childList: true,
      subtree: true,
    });
    const named = [this.text.handle, this.itemLabel];
    const renamed = named.some((source, index) => source !== this.#named[index]);
    this.#named = named;
    this.#changed(this.#observer.takeRecords(), renamed || this.#rows.size === 0);
  }

  public override disconnectedCallback(): void {
    super.disconnectedCallback();
    this.#observer?.disconnect();
    this.#pointer.stop();
    this.#close(false);
    this.#tree?.dispose();
    this.#tree = undefined;
    this.#menu = null;
    this.#rows.clear();
    this.#failed.clear();
    clearTimeout(this.#spoken);
  }

  // ── The items ──────────────────────────────────────────────────────────────

  #handle(id: string | null): HTMLElement | null {
    return (id === null ? null : this.#rows.get(id)?.handle) ?? null;
  }

  /** The item whose handle `target` is in; `undefined` for anything else, a list in an item included. */
  #itemOf(target: EventTarget | null): string | undefined {
    const handle = (target as Element).closest(`[${HANDLE}]`);
    const id = handle?.closest(`[${ITEM}]`)?.getAttribute(ITEM);
    return id != null && this.#handle(id) === handle ? id : undefined;
  }

  get #list(): Element | null {
    return this.querySelector(':scope > ul, :scope > ol');
  }

  /** Take in what the application did to its nodes since the last look. */
  #catchUp(): void {
    this.#changed(this.#observer?.takeRecords() ?? []);
  }

  #changed(records: readonly MutationRecord[], everything = false): void {
    const list = this.#list;
    const touched = new Set<Node>();
    let relevant = everything;
    for (const { attributeName, target } of records) {
      // Classes are watched for the handles alone.
      if (attributeName === 'class' && !(target as Element).hasAttribute(HANDLE)) continue;
      if (this.#menu?.contains(target) === true) continue;
      relevant = true;
      let node: Node | null = target;
      while (node !== null && node.parentNode !== list) node = node.parentNode;
      if (node !== null) touched.add(node);
    }
    if (relevant) this.#read(list, (item) => everything || touched.has(item));
  }

  #read(list: Element | null, isStale: (item: Element) => boolean): void {
    const items = new Map<string, HTMLElement>();
    for (const item of list?.children ?? []) {
      const id = item.getAttribute(ITEM);
      if (id !== null) items.set(id, item as HTMLElement);
    }

    const before = this.#rows;
    const handles = new Map<HTMLElement, HTMLElement | null>();
    let own = true;
    for (const [id, item] of items) {
      const row = before.get(id);
      const handle = row?.item === item && !isStale(item) ? row.handle : handleIn(item);
      if (handle !== null && !made.has(handle)) own = false;
      handles.set(item, handle);
    }

    const previous = this.#order;
    this.#order = showOrder(previous, [...items.keys()]);
    this.#rows = new Map();
    let position = 0;
    for (const [id, item] of items) {
      position += 1;
      const row = before.get(id);
      const text =
        row?.item === item && !isStale(item)
          ? row.text
          : textOf(item).replaceAll(/\s+/g, ' ').trim();
      const handle = this.#placeHandle(item, handles.get(item)!, own);
      this.#rows.set(id, { handle, item, text });
      if (handle !== null) this.#dress(handle, this.#nameOf(id, position));
    }
    if (own !== this.#own) {
      this.#own = own;
      this.requestUpdate();
    }
    this.#keepFocus(previous.shown);
    this.#pointer.refresh(this.#order.held);
    this.#lookForFailed();
    // What was written here is no news.
    this.#observer?.takeRecords();
  }

  /** The handle of `item`: the author's, or one of ours as its last child. */
  #placeHandle(item: HTMLElement, found: HTMLElement | null, own: boolean): HTMLElement | null {
    if (!own) {
      if (found === null || !made.has(found)) return found;
      found.remove();
      return null;
    }
    let handle = found;
    if (handle === null) {
      const button = this.ownerDocument.createElement('button');
      button.type = 'button';
      button.setAttribute(HANDLE, '');
      button.classList.add(...ownHandleClasses);
      made.add(button);
      handle = button;
    }
    if (item.lastChild !== handle) item.append(handle);
    return handle;
  }

  /** Put on `handle` what makes it a menu button. What the author wrote there stays. */
  #dress(handle: HTMLElement, name: string): void {
    if (!handle.hasAttribute('aria-haspopup')) {
      // How the author keeps a button that does nothing yet off the page.
      handle.hidden = false;
      // A finger on it drags, and scrolls the page from anywhere else. A long press selects nothing.
      for (const [property, value] of handleStyle) handle.style.setProperty(property, value);
      handle.setAttribute('aria-haspopup', 'menu');
      handle.setAttribute('aria-keyshortcuts', `${shortcutAria(UP)} ${shortcutAria(DOWN)}`);
      setOpenerState(handle, false);
    }
    const isEmpty = handle.textContent.trim() === '' && handle.childElementCount === 0;
    if (!isEmpty) return;
    if (!handle.classList.contains(handleClasses[0]!)) handle.classList.add(...handleClasses);
    const label = handle.getAttribute('aria-label');
    if (handle.hasAttribute('aria-labelledby') || (label !== null && label !== given.get(handle))) {
      return;
    }
    const wanted = this.text.handle(name);
    if (label === wanted) return;
    given.set(handle, wanted);
    handle.setAttribute('aria-label', wanted);
  }

  #nameOf(id: string, position: number): string {
    return this.itemLabel?.(id) || this.#rows.get(id)?.text || String(position);
  }

  // ── Focus ──────────────────────────────────────────────────────────────────

  get #active(): Element | null {
    return (this.getRootNode() as Document | ShadowRoot).activeElement;
  }

  /** After a change of the nodes: the focus and the menu follow their item, and go to the item that took its
   * place when it is gone. */
  #keepFocus(previous: readonly string[]): void {
    const opened = this.#opened;
    const active = this.#active;
    // An item of a menu that closes keeps the focus until the next frame.
    let isLost = active === null || active === this.ownerDocument.body;
    if (opened !== null && !this.#rows.has(opened)) {
      if (this.#menu?.contains(active) === true) {
        this.#focused = opened;
        isLost = true;
      }
      this.#close(false);
    }
    if (this.#focused !== null) {
      const id = this.#heirOf(this.#focused, previous);
      const handle = this.#handle(id);
      this.#focused = id;
      if (handle !== active && (isLost || this.#itemOf(active) !== undefined)) {
        handle?.focus({ preventScroll: true });
      }
    }
    const followed = this.#followed;
    if (followed === null || this.#order.held.has(followed)) return;
    this.#followed = null;
    this.#rows.get(followed)?.item.scrollIntoView({ block: 'nearest' });
  }

  /** `id`, or when that is gone the item after it, else the one before it. */
  #heirOf(id: string, previous: readonly string[]): string | null {
    if (this.#rows.has(id)) return id;
    const at = previous.indexOf(id);
    const isHere = (other: string): boolean => this.#rows.has(other);
    return previous.slice(at + 1).find(isHere) ?? previous.slice(0, at).findLast(isHere) ?? null;
  }

  readonly #focusCame = (event: FocusEvent): void => {
    clearTimeout(this.#blurred);
    this.#focused = this.#itemOf(event.target) ?? null;
    // A region that enters the page right before its text can be missed.
    if (this.#focused !== null) mountAnnouncer();
  };

  /** The focus went elsewhere, or nowhere. The second is also what a removed node looks like in some engines,
   * so that waits until the change of the nodes has been seen. */
  readonly #focusWent = (event: FocusEvent): void => {
    if (event.relatedTarget !== null) {
      this.#focused = null;
      return;
    }
    clearTimeout(this.#blurred);
    this.#blurred = setTimeout(() => {
      if (this.#active !== this.#handle(this.#focused)) this.#focused = null;
    });
  };

  // ── Moving ─────────────────────────────────────────────────────────────────

  #move(id: string, direction: MoveDirection, isHeld = false): void {
    this.#catchUp();
    const { projected } = this.#order;
    const from = projected.indexOf(id);
    if (from < 0) return;
    const to = positionAfter(from, direction, projected.length);
    if (to !== from) this.#moveTo(id, to, { follows: true, isHeld });
    else if (!isHeld) this.#announce(id, 'position');
  }

  /** The user dropped `id` before or after `beside`, where it also goes among moves not shown yet. */
  #drop(id: string, beside: string, isAfter: boolean): boolean {
    const { held, projected } = this.#order;
    const at = projected.filter((other) => other !== id).indexOf(beside);
    if (at < 0) return false;
    const to = isAfter ? at + 1 : at;
    // An earlier move that is not shown yet takes it there.
    if (projected[to] === id) return held.has(id);
    return this.#moveTo(id, to, { follows: false, isHeld: false });
  }

  /** Report the move of `id` to the position `to`. `false` when it was refused at once. `follows`: scroll to
   * the item when it is there. */
  #moveTo(
    id: string,
    to: number,
    { follows, isHeld }: { readonly follows: boolean; readonly isHeld: boolean }
  ): boolean {
    const before = this.#order;
    const { move, state } = moveItem(before, id, to)!;
    this.#failed.delete(id);
    // First, so that a handler that shows the move at once finds it.
    this.#order = state;
    this.#followed = follows ? id : null;
    const isAllowed = this.emit('item-move', move);
    const isTaken = isAllowed && this.#commit(move);
    if (!isTaken) {
      this.#order = before;
      this.#followed = null;
    }
    this.#announce(id, isTaken ? 'moved' : 'notMoved', isHeld && isTaken);
    if (isAllowed && !isTaken) {
      this.#catchUp();
      this.#fail(move);
    }
    return isTaken;
  }

  /** Hand `move` to the application. `false` when `commit` threw. */
  #commit(move: Move): boolean {
    let outcome: Promise<void> | void;
    try {
      outcome = this.commit?.(move);
    } catch {
      return false;
    }
    const { id } = move;
    if (outcome === undefined) {
      this.#last.delete(id);
      return true;
    }
    this.#last.set(id, move);
    // That it was stored ends nothing else: the move is held until the page shows it.
    outcome.then(
      () => this.#last.get(id) === move && this.#last.delete(id),
      () => this.#undo(move)
    );
    return true;
  }

  /** `commit` rejected `move`. Answers can come in any order, and only the last move of an item counts. */
  #undo(move: Move): void {
    this.#catchUp();
    const { id } = move;
    if (this.#last.get(id) !== move) {
      this.#order = dropEarlierMove(this.#order, id);
      return;
    }
    this.#last.delete(id);
    // Other moves that are held were counted from this one.
    this.#order = showing(this.#order.shown);
    this.#pointer.putBack();
    if (this.#followed === id) this.#followed = null;
    if (!this.isConnected) return;
    this.#announce(id, 'notMoved');
    this.#fail(move);
  }

  /** `move` could not be stored. Mark its item now, or when the page no longer shows the move. */
  #fail(move: Move): void {
    if (isAt(this.#order.shown, move)) this.#failed.set(move.id, move);
    else this.#mark(move, this.#seen.has(move));
  }

  /** After a change of the nodes: note which pending moves the page shows, and mark the failed ones that it
   * has taken back. */
  #lookForFailed(): void {
    const { shown } = this.#order;
    for (const move of this.#last.values()) if (isAt(shown, move)) this.#seen.add(move);
    for (const [id, move] of this.#failed) {
      if (isAt(shown, move)) continue;
      this.#failed.delete(id);
      this.#mark(move, true);
    }
  }

  #mark(move: Move, wasShown: boolean): void {
    const row = this.#rows.get(move.id);
    if (row !== undefined) this.#pointer.failed(row.item, move, wasShown);
  }

  /** Say where `id` is. While a key is held, only the last place counts. */
  #announce(id: string, message: 'moved' | 'notMoved' | 'position', isHeld = false): void {
    const { projected } = this.#order;
    const position = projected.indexOf(id) + 1;
    if (position === 0) return;
    const text = this.text[message](this.#nameOf(id, position), position, projected.length);
    clearTimeout(this.#spoken);
    if (isHeld) this.#spoken = setTimeout(() => announce(text), KEY_REST_MS);
    else announce(text);
  }

  /** The first pointer, with its main button. On a Mac, a click with Control is one of the second button. */
  readonly #grabbed = (event: PointerEvent): void => {
    if (event.defaultPrevented || event.button !== 0 || !event.isPrimary || event.ctrlKey) return;
    const id = this.#itemOf(event.target);
    if (id !== undefined) this.#pointer.press(event, id);
  };

  readonly #pressed = (event: KeyboardEvent): void => {
    if (event.defaultPrevented || this.#pointer.isDragging) return;
    const id = this.#itemOf(event.target);
    if (id === undefined) return;
    const { key } = event;
    const isArrow = key === 'ArrowUp' || key === 'ArrowDown';
    if (event.altKey && isArrow && !event.ctrlKey && !event.metaKey && !event.shiftKey) {
      event.preventDefault();
      this.#move(id, key === 'ArrowUp' ? 'up' : 'down', event.repeat);
      return;
    }
    if (hasCommandModifier(event) || !(isArrow || key === 'Enter' || key === ' ')) return;
    event.preventDefault();
    // The press that chose a move is still held when the focus comes back here.
    if (isArrow || !event.repeat) this.#openMenu(id, key === 'ArrowUp');
  };

  // ── The menu ───────────────────────────────────────────────────────────────

  readonly #clicked = (event: MouseEvent): void => {
    const id = this.#itemOf(event.target);
    if (id === undefined) return;
    if (this.#opened === id) this.#close(true);
    else this.#openMenu(id, false);
  };

  #openMenu(id: string, atEnd: boolean): void {
    this.#catchUp();
    this.#close(false);
    const handle = this.#handle(id);
    if (handle === null) return;
    this.#opened = id;
    this.requestUpdate();
    this.flushUpdate();
    const menu = this.#buildMenu();
    handle.setAttribute('aria-controls', menu.id);
    nameFromTrigger(menu, handle);
    setOpenerState(handle, true);
    setPopoverVisible(menu, true);
    this.#anchor.start();
    this.#disposeOutside = listenOutsidePointer(
      (target) => menu.contains(target) || this.#handle(this.#opened)?.contains(target) === true,
      () => this.#close(false)
    );
    const isEnabled = (item: HTMLElement): boolean => !item.hasAttribute('aria-disabled');
    const items = this.#tree!.items(menu);
    this.#tree!.openRoot(atEnd ? items.findLastIndex(isEnabled) : items.findIndex(isEnabled));
  }

  #buildMenu(): HTMLElement {
    if (this.#menu !== null) return this.#menu;
    const menu = this.querySelector<HTMLElement>(':scope > [data-reorder-list-menu]')!;
    this.#menu = menu;
    initPopoverContent(menu, 'sb-reorder-list-menu', { role: 'menu' });
    this.#tree = new MenuTree({
      close: (restoreFocus) => this.#close(restoreFocus),
      contentSelector: '[data-menu-content]',
      focusRoot: () => this.#handle(this.#opened)?.focus({ preventScroll: true }),
      host: this,
      idPrefix: 'sb-reorder-list-menu',
      itemSelector: '[data-menu-item]',
      root: menu,
    });
    return menu;
  }

  #close(restoreFocus: boolean): void {
    const handle = this.#handle(this.#opened);
    if (this.#opened === null) return;
    this.#opened = null;
    this.#tree?.closeFrom(0);
    if (this.#menu !== null) setPopoverVisible(this.#menu, false);
    this.#anchor.stop();
    this.#disposeOutside?.();
    this.#disposeOutside = undefined;
    if (handle === null) return;
    setOpenerState(handle, false);
    if (restoreFocus) handle.focus({ preventScroll: true });
  }
}

/**
 * `<sb-reorder-list>` for a lit template. Key the items, so that the nodes move with them:
 *
 * ```ts
 * reorderList(
 *   { onItemMove: ({ id, to }) => moveTask(id, to) },
 *   html`<ul aria-label="Tasks">
 *     ${keyedRepeat(tasks(), (task) => task.id, (task) => html`<li data-reorder-list-item=${task.id}>${task.title}</li>`)}
 *   </ul>`
 * );
 * ```
 */
export const reorderList: (
  options: ReorderListOptions,
  ...children: readonly unknown[]
) => TemplateResult = /* @__PURE__ */ elementFactory(ReorderListElement, 'reorder-list');

/** StateBloom's default tag for the reorder list (the `sb-*` prefix, ADR-0006 §2). Pass an explicit tag to
 * {@link defineReorderList} to register under another. */
export const REORDER_LIST_DEFAULT_TAG = 'sb-reorder-list';

/**
 * Register {@link ReorderListElement} under `tag` (default {@link REORDER_LIST_DEFAULT_TAG}). Registration is
 * caller-invoked, so importing this module has no side effect, and idempotent via `defineElement`.
 */
export function defineReorderList(tag: `${string}-${string}` = resolveTag('reorder-list')): void {
  defineElement(tag, ReorderListElement);
}

// The default-prefix tag (see `accordion.ts`).
declare global {
  interface HTMLElementEventMap {
    'item-move': CustomEvent<ReorderListItemMoveDetail>;
  }
  interface HTMLElementTagNameMap {
    'sb-reorder-list': ReorderListElement;
  }
}
