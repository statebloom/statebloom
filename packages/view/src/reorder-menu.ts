// The button that stands for an item the user can move, and its menu: what it looks like, its keys, its text and
// how it opens. `<sb-reorder-list>` and the handles of a grid (reorderable-rows.ts) share it. Internal.
//
// One menu for all items, built when it is first opened. Its behavior is `menu-tree.ts`, the one of `<sb-menu>`.
import { AnchorController, type Placement } from './anchor-controller.js';
import { messageSource, type MessageSource, type ReorderListMessages } from './messages.js';
import { MenuTree, setOpenerState } from './overlays/menu-tree.js';
import {
  initPopoverContent,
  listenOutsidePointer,
  nameFromTrigger,
  setPopoverVisible,
} from './overlays/popover-visibility.js';
import type { MoveDirection } from './reorder.js';
import { shortcutAria, shortcutText } from './shortcuts.js';
import type { Dispose } from './signals.js';
import { html, nothing, type TemplateResult } from 'lit-html';

export const reorderListText: MessageSource<ReorderListMessages> = /* @__PURE__ */ messageSource({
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
    sorted: 'Clear the sort to move rows',
  },
});

const UP = 'alt+ArrowUp';
const DOWN = 'alt+ArrowDown';
/** What `aria-keyshortcuts` says of the keys that move an item by one place. */
export const moveShortcuts = (): string => `${shortcutAria(UP)} ${shortcutAria(DOWN)}`;

/** The direction `event` moves an item in, if it is one of these keys. */
export function movesToward({
  altKey,
  ctrlKey,
  key,
  metaKey,
  shiftKey,
}: KeyboardEvent): 'down' | 'up' | undefined {
  if (!altKey || ctrlKey || metaKey || shiftKey) return undefined;
  return key === 'ArrowUp' ? 'up' : key === 'ArrowDown' ? 'down' : undefined;
}

/** The query for the side of the handles: a mouse has them before the text, and a finger after it, beside the thumb
 * that would cover what lies between. */
export const coarsePointer = (): MediaQueryList => window.matchMedia('(pointer: coarse)');

// Two columns of dots, drawn with borders, which forced colors keep.
export const handleClasses =
  "sb:inline-flex sb:size-[max(var(--sb-control-sm,2rem),var(--sb-target-min,24px))] sb:shrink-0 sb:cursor-grab sb:items-center sb:justify-center sb:rounded-control sb:border-0 sb:bg-transparent sb:p-0 sb:text-text-muted sb:transition-colors sb:duration-fast sb:ease-standard sb:hover:bg-surface-muted sb:hover:text-app-fg sb:active:translate-y-px sb:active:bg-surface-muted sb:data-[state=open]:bg-surface-muted sb:focus-visible:outline-hidden sb:focus-visible:ring-focus sb:focus-visible:ring-focus-ring sb:print:hidden sb:before:box-border sb:before:block sb:before:h-4 sb:before:w-2.5 sb:before:border-0 sb:before:border-x-3 sb:before:border-dotted sb:before:border-current sb:before:content-['']".split(
    ' '
  );
/** What a drag depends on. It is no class, since a handle with content of the author's gets none. */
export const handleStyle = [
  ['touch-action', 'none'],
  ['user-select', 'none'],
  ['-webkit-user-select', 'none'],
  ['-webkit-touch-callout', 'none'],
] as const;

const menuClass =
  'sb:m-0 sb:min-w-40 sb:rounded-control sb:border sb:border-border sb:bg-surface sb:p-1 sb:text-sm sb:font-normal sb:text-app-fg sb:shadow-overlay';
const menuItemClass =
  'sb:flex sb:w-full sb:min-w-0 sb:min-h-[var(--sb-target-min,24px)] sb:cursor-default sb:items-center sb:gap-2 sb:rounded-[calc(var(--sb-radius-md)-4px)] sb:border-0 sb:bg-transparent sb:px-2 sb:py-1.5 sb:text-start sb:font-[family-name:inherit] sb:text-sm sb:font-normal sb:text-app-fg sb:outline-none sb:transition-colors sb:duration-fast sb:ease-standard sb:select-none sb:data-[highlighted]:bg-accent-soft sb:data-[highlighted]:text-accent-soft-text sb:data-[highlighted]:outline-solid sb:data-[highlighted]:outline-1 sb:data-[highlighted]:-outline-offset-1 sb:data-[highlighted]:outline-focus-ring sb:forced-colors:data-[highlighted]:outline-solid sb:forced-colors:data-[highlighted]:outline-2 sb:forced-colors:data-[highlighted]:-outline-offset-2 sb:data-[disabled]:cursor-not-allowed sb:data-[disabled]:text-text-muted sb:data-[disabled]:data-[highlighted]:bg-surface-muted sb:data-[disabled]:data-[highlighted]:text-text-muted sb:forced-colors:data-[disabled]:[color:GrayText] sb:forced-colors:data-[disabled]:line-through';

/** While a key is held, how long it has to rest before the position is announced, in ms. */
export const KEY_REST_MS = 150;

export interface ReorderMenuHost {
  /** The menu of an item opens or closes, and {@link ReorderMenu.template} is to be rendered now. */
  readonly changed: () => void;
  /** The element the menu is rendered in, as a child of its own. */
  readonly element: HTMLElement;
  /** Put the focus back to where it was before the menu of `handle` opened. */
  readonly focusBack: (handle: HTMLElement | null) => void;
  /** The button of an item. */
  readonly handle: (id: string) => HTMLElement | null;
  /** The user chose a move. */
  readonly move: (id: string, direction: MoveDirection) => void;
  readonly placement: () => Placement;
  /** Where an item is: its position from 0, in how many. */
  readonly position: (id: string) => readonly [position: number, count: number];
  /** What has both the buttons and the menu in it. The menu closes when the focus leaves it. */
  readonly scope: HTMLElement;
  readonly text: () => ReorderListMessages;
}

/** How many handles got an id here. */
let handles = 0;

export class ReorderMenu {
  readonly #anchor: AnchorController;
  #disposeOutside: Dispose | undefined;
  readonly #host: ReorderMenuHost;
  #menu: HTMLElement | null = null;
  #opened: string | null = null;
  #tree: MenuTree | undefined;

  public constructor(host: ReorderMenuHost) {
    this.#host = host;
    this.#anchor = new AnchorController(null, {
      floating: () => this.#menu,
      placement: host.placement,
      reference: () => this.#handle,
    });
  }

  /** The item whose menu is open. */
  public get opened(): string | null {
    return this.#opened;
  }

  /** Whether `node` is in the menu. */
  public contains(node: Node | null): boolean {
    return this.#menu?.contains(node) === true;
  }

  get #handle(): HTMLElement | null {
    return this.#opened === null ? null : this.#host.handle(this.#opened);
  }

  public template(): unknown {
    const id = this.#opened;
    // The menu stays once it was open: its listeners are on it.
    if (id === null && this.#menu === null) return nothing;
    const text = this.#host.text();
    const [position, count] = id === null ? [0, 0] : this.#host.position(id);
    const isFirst = position <= 0;
    const isLast = position === count - 1;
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
        @click=${() => this.#host.move(this.#opened!, direction)}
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

  /** Open the menu of `id`, with its first choice highlighted or, `atEnd`, its last. */
  public open(id: string, atEnd: boolean): void {
    this.close(false);
    const handle = this.#host.handle(id);
    if (handle === null) return;
    this.#opened = id;
    this.#host.changed();
    const menu = this.#build();
    handle.setAttribute('aria-controls', menu.id);
    // `nameFromTrigger` has one id for the trigger of a menu, and this menu has many.
    handle.id ||= `${menu.id}-${(handles += 1)}`;
    nameFromTrigger(menu, handle);
    setOpenerState(handle, true);
    setPopoverVisible(menu, true);
    this.#anchor.start();
    this.#disposeOutside = listenOutsidePointer(
      (target) => menu.contains(target) || this.#handle?.contains(target) === true,
      () => this.close(false)
    );
    const isEnabled = (item: HTMLElement): boolean => !item.hasAttribute('aria-disabled');
    const items = this.#tree!.items(menu);
    this.#tree!.openRoot(atEnd ? items.findLastIndex(isEnabled) : items.findIndex(isEnabled));
  }

  #build(): HTMLElement {
    if (this.#menu !== null) return this.#menu;
    const { element, focusBack, scope } = this.#host;
    const menu = element.querySelector<HTMLElement>(':scope > [data-reorder-list-menu]')!;
    this.#menu = menu;
    initPopoverContent(menu, 'sb-reorder-list-menu', { role: 'menu' });
    this.#tree = new MenuTree({
      close: (restoreFocus) => this.close(restoreFocus),
      contentSelector: '[data-menu-content]',
      focusRoot: () => focusBack(this.#handle),
      host: scope,
      idPrefix: 'sb-reorder-list-menu',
      itemSelector: '[data-menu-item]',
      root: menu,
    });
    return menu;
  }

  public close(restoreFocus: boolean): void {
    const handle = this.#handle;
    if (this.#opened === null) return;
    this.#opened = null;
    this.#tree?.closeFrom(0);
    if (this.#menu !== null) setPopoverVisible(this.#menu, false);
    this.#anchor.stop();
    this.#disposeOutside?.();
    this.#disposeOutside = undefined;
    if (handle !== null) setOpenerState(handle, false);
    if (restoreFocus) this.#host.focusBack(handle);
  }

  public dispose(): void {
    this.close(false);
    this.#tree?.dispose();
    this.#tree = undefined;
    this.#menu = null;
  }
}
