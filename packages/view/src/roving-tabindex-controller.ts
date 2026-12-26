// A generic, standalone, accessible roving-tabindex primitive built as a ReactiveController. Unlike
// the roving focus built into virtual-list.ts (a deliberately reduced row-level `role="grid"`
// scope), this is a reusable primitive with no app coupling: it takes injected accessors for its
// container and its focusable items and owns nothing else.
//
// Default pattern: listbox / option with `aria-selected` (WAI-ARIA APG "Listbox" and "Keyboard
// Interaction"), moved through with Up and Down. A listbox rather than menu/menuitem because a
// listbox is the neutral "a set of items, one active/selected" collection that generalizes across
// consumers, whereas menu/menuitem carries menu-invocation and dismiss-on-activate semantics that
// belong to a specific widget, not a generic focus manager. The `role`, `itemRole`,
// `selectionAttribute` and `orientation` options describe any other set, such as a toolbar of
// buttons or a list of links. Only a listbox implies item semantics: for every other role the items
// keep their own unless the options say otherwise, because `option` and `aria-selected` are wrong on
// a toolbar's buttons. Left and Right swap under `dir=rtl` (see `text-direction.ts`). A listbox also
// has the APG's type-ahead (see `type-ahead.ts`); the other roles do not.
//
// Focus model: roving tabindex. Exactly one item carries `tabindex="0"` (the active item, reachable
// by Tab), every other carries `tabindex="-1"` (reachable only via the arrow keys this controller
// handles), which is the standard technique for making a composite widget a single Tab stop. The
// active item also carries `data-highlighted`, the styling hook of ADR-0008: the items are plain
// nodes of the attaching component, so it is an attribute. This
// invariant is re-applied on every host re-render, not only at connect/keyboard-move time:
// `hostUpdated` re-runs `applyRoles`/`applyActive` against the current `options.items()` so a
// filtered/re-rendered item set (the normal case for the signal-driven views this attaches to) never
// leaves new items without a role or extra Tab stops behind, and it does not move focus.
import { isInsideEditableControl } from './editable-control.js';
import { hasCommandModifier } from './modifier-keys.js';
import type { ReactiveController, ReactiveControllerHost } from './reactive-controller.js';
import { resolveTextDirection } from './text-direction.js';
import { TypeAhead } from './type-ahead.js';

/** Container roles whose implicit `aria-orientation` is horizontal. */
const HORIZONTAL_ROLES: ReadonlySet<string> = new Set(['menubar', 'tablist', 'toolbar']);

/** Container roles that support `aria-orientation`; on any other role the attribute is invalid. */
const ORIENTED_ROLES: ReadonlySet<string> = new Set([
  ...HORIZONTAL_ROLES,
  'listbox',
  'menu',
  'radiogroup',
  'tree',
]);

/** Construction options for {@link RovingTabindexController}. */
export interface RovingTabindexOptions {
  /** The container the keydown listener attaches to; gets {@link role}. */
  container: () => HTMLElement | null;
  /** The role written on each item; `null` writes none, so the item keeps its own. Default `'option'`
   * in a listbox and `null` for any other {@link role}. */
  itemRole?: string | null;
  /** The focusable items, in DOM order; each gets a managed `tabindex`, plus {@link itemRole} and
   * {@link selectionAttribute}, and the active one gets `data-highlighted`. Leave disabled items
   * out: they cannot take focus. */
  items: () => HTMLElement[];
  /**
   * Called when Enter or Space is pressed on an item (the keyboard counterpart of a click on it),
   * with that item and its index. It fires once per press and ignores key repeat. With this option set,
   * the controller also cancels the key's default (Space would otherwise scroll the page); without
   * it, Enter and Space are left alone. A key pressed in an element nested inside an item (a button
   * in the row, say) belongs to that element and does not activate the item.
   */
  onActivate?: (index: number, item: HTMLElement) => void;
  /** Notified after the active item changes (keyboard move). Not called for the initial application. */
  onActiveChange?: (index: number, item: HTMLElement) => void;
  /**
   * The arrow keys that move: Up and Down when `'vertical'`, Left and Right when `'horizontal'`
   * (swapped in a right-to-left container). The other pair is left to the page. Default: the
   * orientation {@link role} implies, `'horizontal'` for `toolbar`, `tablist` and `menubar` and
   * `'vertical'` otherwise. When given, it is also written as `aria-orientation` on a container whose
   * {@link role} supports that attribute; with `role: null` the markup states it.
   */
  orientation?: 'horizontal' | 'vertical';
  /**
   * The role written on the container. Default `'listbox'`. `'toolbar'` makes a toolbar that moves
   * on Left and Right and leaves its buttons' semantics alone. `null` writes no role, for markup
   * that already has the right one (the links of a `<ul>`).
   */
  role?: string | null;
  /**
   * The attribute that marks the active item: `"true"` on it and `"false"` on the others. `null`
   * writes none, for a set whose active item means only "focused" or whose view writes the selection
   * itself. Default `'aria-selected'` in a listbox and `null` for any other {@link role}.
   */
  selectionAttribute?: 'aria-checked' | 'aria-current' | 'aria-selected' | null;
}

/**
 * Manages roving-tabindex focus (arrow-key navigation) over a set of items: a vertical listbox unless
 * the `role`, `itemRole`, `selectionAttribute` and `orientation` options describe another set. On
 * connect it applies the roles and the initial tabindex/selection state (item 0 active); it handles
 * ArrowUp/ArrowDown (ArrowLeft/ArrowRight when horizontal) to
 * move the active item and Home/End to jump to the ends, clamping at the bounds (no wrap, as a
 * deterministic default; a consumer wanting wrap can layer it via `onActiveChange`). With `onActivate`
 * set, Enter and Space on an item call it, so an item selected by click is selectable by keyboard too.
 * In a listbox, typing a character moves to the next item whose label (its `aria-label`, else its
 * text) starts with what was typed; characters typed in quick succession form a prefix, in which
 * Space is a character and does not activate, and a repeated character cycles through the matches. A
 * key an earlier handler called `preventDefault()` on, and one from a text field or another element
 * that is neither an item nor the container, is left alone. Each move updates
 * `tabindex`, `data-highlighted` and the selection attribute and moves real DOM focus to the newly-active item. Except in
 * a vertical listbox, a text field or other editable control that is not itself an item keeps its
 * arrow, Home and End keys. The keydown listener
 * is attached in `hostConnected` and detached in `hostDisconnected`, like every other controller.
 *
 * `hostUpdated` re-applies roles and re-syncs the roving tabindex on every host re-render. This is
 * needed because `options.items()` is a live accessor over a signal-driven view: items can be added,
 * removed, filtered, or reordered after connect, and a re-render is the only signal this controller
 * gets that the set may have changed. It re-runs `applyRoles` (so newly-added items get their
 * role) and re-syncs the roving tabindex without moving focus or firing `onActiveChange`,
 * both of which are reserved for actual keyboard moves. The controller tracks the active item and derives its index:
 * after a reorder or filter the tab stop stays on the same element and `active` re-resolves to its
 * new index; only when that element is gone does the old index (re-clamped) pick the next.
 */
export class RovingTabindexController implements ReactiveController {
  private activeIndex = 0;
  private activeItem: HTMLElement | null = null;
  /** The element the keydown/focusin listeners are on; the template may replace the container. */
  private attachedTo: HTMLElement | null = null;
  private readonly role: string | null;
  private readonly itemRole: string | null;
  private readonly selectionAttribute: string | null;
  private readonly orientation: 'horizontal' | 'vertical';
  /** The listbox's search buffer; null for any other role. */
  private readonly typeAhead: TypeAhead | null;

  constructor(
    host: ReactiveControllerHost,
    private readonly options: RovingTabindexOptions
  ) {
    const { itemRole, orientation, role = 'listbox', selectionAttribute } = options;
    const listbox = role === 'listbox';
    this.role = role;
    this.itemRole = itemRole === undefined && listbox ? 'option' : (itemRole ?? null);
    this.selectionAttribute =
      selectionAttribute === undefined && listbox ? 'aria-selected' : (selectionAttribute ?? null);
    this.orientation =
      orientation ?? (role !== null && HORIZONTAL_ROLES.has(role) ? 'horizontal' : 'vertical');
    this.typeAhead = listbox ? new TypeAhead() : null;
    host.addController(this);
  }

  hostConnected(): void {
    this.attach(this.options.container());
    this.applyRoles();
    this.applyActive(this.resolveActiveIndex(), false);
  }

  hostDisconnected(): void {
    this.attach(null);
  }

  /** Move the listeners to `container`; a no-op when they are already there. */
  private attach(container: HTMLElement | null): void {
    if (container === this.attachedTo) return;
    this.attachedTo?.removeEventListener('keydown', this.handleKeydown);
    this.attachedTo?.removeEventListener('focusin', this.handleFocusin);
    container?.addEventListener('keydown', this.handleKeydown);
    container?.addEventListener('focusin', this.handleFocusin);
    this.attachedTo = container;
  }

  hostUpdated(): void {
    // The host re-rendered: items() may have added, removed, filtered, or reordered items.
    // Re-apply the roles so new items get theirs, and re-sync the roving tabindex
    // (exactly one tabindex="0") on the same active item at its new index. moveFocus=false: a
    // re-render must never steal focus.
    this.attach(this.options.container()); // follow a container the template replaced
    this.applyRoles();
    this.applyActive(this.resolveActiveIndex(), false);
  }

  /** The index of the currently active (tabbable) item. */
  get active(): number {
    return this.activeIndex;
  }

  private applyRoles(): void {
    const { itemRole, role } = this;
    if (role !== null) {
      const container = this.options.container();
      container?.setAttribute('role', role);
      if (this.options.orientation !== undefined && ORIENTED_ROLES.has(role)) {
        container?.setAttribute('aria-orientation', this.orientation);
      }
    }
    if (itemRole !== null) {
      for (const item of this.options.items()) item.setAttribute('role', itemRole);
    }
  }

  /** The active item's current index; the remembered index (re-clamped by `applyActive`)
   *  when that item has left the set or none was resolved yet. */
  private resolveActiveIndex(): number {
    const index = this.activeItem ? this.options.items().indexOf(this.activeItem) : -1;
    return index === -1 ? this.activeIndex : index;
  }

  /** Set exactly one active item: tabindex 0 + selection attribute true on it, tabindex -1 + false
   *  on the rest, with `data-highlighted` on the active one only. Clamps `index` into range and (when `moveFocus`) moves DOM focus to the active element. */
  private applyActive(index: number, moveFocus: boolean): void {
    const items = this.options.items();
    if (items.length === 0) {
      this.activeItem?.removeAttribute('data-highlighted');
      return;
    }
    const next = Math.max(0, Math.min(index, items.length - 1));
    const nextItem = items[next] ?? null;
    // An item that left the set is not visited below, so its mark is removed here.
    if (this.activeItem !== nextItem) this.activeItem?.removeAttribute('data-highlighted');
    this.activeIndex = next;
    this.activeItem = nextItem;
    items.forEach((item, i) => {
      const isActive = i === next;
      item.setAttribute('tabindex', isActive ? '0' : '-1');
      item.toggleAttribute('data-highlighted', isActive);
      if (this.selectionAttribute !== null) {
        item.setAttribute(this.selectionAttribute, isActive ? 'true' : 'false');
      }
    });
    if (moveFocus) {
      const active = items[next];
      if (active) {
        active.focus();
        this.options.onActiveChange?.(next, active);
      }
    }
  }

  /** Focus entering an item by pointer or `.focus()` makes it the active item. Never moves
   *  focus and never fires `onActiveChange` (a keyboard-move callback); non-item targets are ignored. */
  private readonly handleFocusin = (event: FocusEvent): void => {
    const target = event.target as Node | null;
    if (!target) return;
    const index = this.options.items().findIndex((item) => item.contains(target));
    if (index !== -1) this.applyActive(index, false);
  };

  /** Enter or Space on an item itself: report it through `onActivate`, once per press. */
  private handleActivationKey(event: KeyboardEvent, items: HTMLElement[]): void {
    const { onActivate } = this.options;
    if (!onActivate) return;
    const index = items.indexOf(event.target as HTMLElement);
    const item = items[index];
    if (!item) return; // a nested control or the container itself: not an activation of an item
    event.preventDefault(); // Space would scroll, Enter would submit a surrounding form
    if (!event.repeat) onActivate(index, item);
  }

  /** Whether the event comes from an editable control that keeps its keys: any that is not itself an
   *  item, except in a vertical listbox, where a filter field in the container moves the options. */
  private inOwnEditableControl(event: KeyboardEvent, items: HTMLElement[]): boolean {
    if (this.role === 'listbox' && this.orientation === 'vertical') return false;
    return (
      this.attachedTo !== null &&
      !items.includes(event.target as HTMLElement) &&
      isInsideEditableControl(event.target, this.attachedTo)
    );
  }

  /** The step `key` takes along the set's axis: 1, -1, or 0 for a key that is not on it. */
  private arrowStep(key: string): number {
    if (this.orientation === 'vertical') {
      return key === 'ArrowDown' ? 1 : key === 'ArrowUp' ? -1 : 0;
    }
    if (key !== 'ArrowRight' && key !== 'ArrowLeft') return 0;
    // Resolved per key press, so a `dir` change applies at once.
    const forward = resolveTextDirection(this.attachedTo) === 'rtl' ? 'ArrowLeft' : 'ArrowRight';
    return key === forward ? 1 : -1;
  }

  /** Move to the item a typed character names (listbox only). True when the key was consumed. */
  private handleTypeAhead(event: KeyboardEvent, items: HTMLElement[]): boolean {
    const { attachedTo, typeAhead } = this;
    const target = event.target as HTMLElement;
    if (
      !typeAhead?.takes(event) ||
      event.defaultPrevented ||
      attachedTo === null ||
      (target !== attachedTo && !items.includes(target)) ||
      isInsideEditableControl(target, attachedTo)
    ) {
      return false;
    }
    const index = typeAhead.match(event, items, this.resolveActiveIndex());
    // A Space in a running search never activates or scrolls, with or without a match.
    if (index !== null || event.key === ' ') event.preventDefault();
    if (index !== null) this.applyActive(index, true);
    return true;
  }

  private readonly handleKeydown = (event: KeyboardEvent): void => {
    if (hasCommandModifier(event)) return;
    const items = this.options.items();
    if (items.length === 0 || this.inOwnEditableControl(event, items)) return;
    if (this.handleTypeAhead(event, items)) return;
    if (event.key === 'Enter' || event.key === ' ') {
      this.typeAhead?.reset();
      this.handleActivationKey(event, items);
      return;
    }
    let next: number;
    if (event.key === 'Home') {
      next = 0;
    } else if (event.key === 'End') {
      next = items.length - 1;
    } else {
      const step = this.arrowStep(event.key);
      if (step === 0) return; // not ours: leave the event (and its default) untouched
      next = this.resolveActiveIndex() + step; // start from the active item's current place
    }
    event.preventDefault();
    this.typeAhead?.reset(); // the search ends where an arrow, Home or End takes over
    this.applyActive(next, true);
  };
}
