// The headless dropdown / context-menu shell: an owned, headless menu, the reusable primitive behind
// every "…" overflow button. Behavioral element over light-DOM children, same shape as
// PopoverElement/TooltipElement; styling is the consumer's, keyed off the ADR-0008 `data-state` /
// `data-highlighted` seams. No application coupling: registration is the caller-invoked
// {@link defineMenu} helper rather than a module-load side-effect, which would defeat tree-shaking.
//
// WAI-ARIA APG "Menu Button": the trigger carries `aria-haspopup="menu"` + `aria-expanded` +
// `aria-controls`; the content is `role="menu"`, named by the trigger unless the author gave it an
// `aria-label` or `aria-labelledby`; each item is `role="menuitem"`. Focus uses roving
// tabindex (exactly one item tabbable, arrows move real focus). A menu owns invocation + dismiss
// semantics, so it does not reuse the generic listbox RovingTabindexController (wrong roles) but
// implements the menu-specific keyboard model:
//   - Trigger: Click / Enter / Space / ArrowDown open to the first item; ArrowUp opens to the last.
//   - Menu: ArrowUp/Down (clamped), Home/End move the highlight; Enter/Space activate; Escape closes
//     and restores focus to the trigger; Tab closes; a click outside closes.
//   - Printable characters move to the next item whose label starts with them (type-ahead).
//   - Submenus: an item owns the `[data-menu-content]` that immediately follows it (see the class
//     comment). ArrowRight (ArrowLeft under rtl), Enter, Space or a click open it; the opposite arrow
//     and Escape step out one level; Tab closes every level. Shared with `sb-menubar`: `menu-tree.ts`.
//   - Activating an item runs its own click, then closes and restores focus to the trigger. An item
//     marked `role="menuitemcheckbox"` or `role="menuitemradio"` keeps that role and keeps the menu
//     open; the caller keeps its `aria-checked` current (see `menu-level.ts`).
//
// Disabled items (`aria-disabled`, never the native `disabled` attribute) are enforced by the shared
// menu behavior in `menu-tree.ts`: keyboard Enter/Space never activates a disabled item, a pointer
// click on one is stopped in the capture phase, and it stays in the roving sequence, like
// `command.ts`'s `CommandItem.disabled`.
import { stopWaitingForParts, whenPartsArrive } from '../late-parts.js';
import { AnchorController, type Placement } from '../anchor-controller.js';
import { defineElement, tag as resolveTag } from '../define-element.js';
import { HTMLElementBase } from '../html-element-base.js';
import { upgradeProperties } from '../upgrade-properties.js';
import { hasCommandModifier } from '../modifier-keys.js';
import { nameCheck } from '../name-check-gate.js';
import { checkNestedMenu } from '../nested-menu-check.js';
import type { Dispose } from '../signals.js';
import { MenuTree, setOpenerState } from './menu-tree.js';
import { parsePlacement } from './placement.js';
import {
  initPopoverContent,
  listenOutsidePointer,
  nameFromTrigger,
  openedNatively,
  setPopoverVisible,
} from './popover-visibility.js';

/**
 * Headless menu element. Light-DOM contract (each item's own click listener runs when it is
 * activated):
 *
 * ```html
 * <sb-menu placement="bottom-start">
 *   <button type="button" data-menu-trigger popovertarget="plan-menu">Actions</button>
 *   <div id="plan-menu" data-menu-content popover>
 *     <a href="/plans/42" data-menu-item>Open</a>
 *     <button type="button" data-menu-item>Rename</button>
 *     <button type="button" data-menu-item>Duplicate</button>
 *     <button type="button" data-menu-item>Delete</button>
 *     <button type="button" data-menu-item aria-disabled="true">Archive (unavailable)</button>
 *   </div>
 * </sb-menu>
 * ```
 *
 * `popovertarget` and `popover` are the browser's own, and optional: with them the menu opens before the
 * element is defined too, and stays open when it is.
 *
 * An item owns the `[data-menu-content]` that is its next element sibling as a submenu, to any depth.
 * The two may be wrapped in one element for layout, which gets `role="none"` unless it has a role:
 *
 * ```html
 * <button type="button" data-menu-item>Share</button>
 * <div data-menu-content><button type="button" data-menu-item>Email</button></div>
 * ```
 *
 * An `<sb-menu>` inside the popup of another menu is not supported: use a submenu. Development
 * builds warn about it (SB404).
 */
export class MenuElement extends HTMLElementBase {
  private trigger: HTMLElement | null = null;
  private content: HTMLElement | null = null;
  private open = false;
  private disposeOutside: Dispose | null = null;
  private tree: MenuTree | null = null;
  // Behind an accessor, which Svelte needs to write a property of a custom element.
  #placement: Placement = 'bottom-start';

  private readonly anchor = new AnchorController(null, {
    floating: () => this.content,
    placement: () => this.placement,
    reference: () => this.trigger,
  });

  /** The preferred side of the trigger. `bottom-start` for no value or one that is no placement. A write
   * moves an open popup. Not reflected. */
  public get placement(): Placement {
    return this.#placement;
  }

  public set placement(next: Placement) {
    // `''` is how a framework clears a property.
    this.#place(next || undefined);
  }

  public static get observedAttributes(): readonly string[] {
    return ['placement'];
  }

  // The field, and no accessor: before the upgrade is done, an own `placement` still shadows it.
  public attributeChangedCallback(_name: string, _old: string | null, value: string | null): void {
    this.#place(value);
  }

  #place(value: unknown): void {
    this.#placement = parsePlacement(this, value, 'bottom-start');
    if (this.anchor.active) this.anchor.start();
  }

  public connectedCallback(): void {
    upgradeProperties(this, ['placement']);
    // A bare `process.env.NODE_ENV` read in a `try`: only the bare expression folds in a production
    // bundle, and a page with no `process` (an import map) gets no warning (see `flush-trace.ts`).
    try {
      if (process.env.NODE_ENV !== 'production') checkNestedMenu(this);
    } catch (error) {
      if (typeof process !== 'undefined' || (error as Error | null)?.name !== 'ReferenceError') {
        throw error;
      }
    }
    this.trigger = this.querySelector<HTMLElement>('[data-menu-trigger]');
    this.content = this.querySelector<HTMLElement>('[data-menu-content]');
    if (!this.trigger || !this.content) {
      whenPartsArrive(this, () => this.connectedCallback());
      return;
    }
    const opened = openedNatively(this, this.content);
    const id = initPopoverContent(this.content, 'sb-menu', { role: 'menu' });
    nameFromTrigger(this.content, this.trigger);
    // Reset `open` to match the closed DOM just re-initialized above. Otherwise a disconnect while
    // open (including a lit-html reorder, which is a disconnect+reconnect) leaves `open` stale `true`
    // against the freshly-closed DOM, so the first post-reconnect trigger click (`onTriggerClick`'s
    // `if (this.open)` branch) runs `close()`, a visual no-op, instead of `openMenu()`.
    this.open = false;

    // The browser would toggle the popup a second time.
    this.trigger.removeAttribute('popovertarget');
    this.trigger.setAttribute('aria-haspopup', 'menu');
    this.trigger.setAttribute('aria-controls', id);
    setOpenerState(this.trigger, false);

    this.trigger.addEventListener('click', this.onTriggerClick);
    this.trigger.addEventListener('keydown', this.onTriggerKeydown);
    this.tree?.dispose();
    this.tree = new MenuTree({
      close: (restoreFocus) => this.close(restoreFocus),
      contentSelector: '[data-menu-content]',
      focusRoot: () => this.trigger?.focus(),
      host: this,
      idPrefix: 'sb-menu-content',
      itemSelector: '[data-menu-item]',
      root: this.content,
    });
    // The popup takes its name from the trigger.
    nameCheck?.(this, { targets: '[data-menu-trigger], [role^="menuitem"]' });
    if (opened) this.openMenu(this.tree.items(this.content).indexOf(opened));
  }

  public disconnectedCallback(): void {
    stopWaitingForParts(this);
    this.trigger?.removeEventListener('click', this.onTriggerClick);
    this.trigger?.removeEventListener('keydown', this.onTriggerKeydown);
    this.tree?.dispose();
    this.tree = null;
    this.disposeOutside?.();
    this.disposeOutside = null;
    this.anchor.stop();
  }

  private readonly onTriggerClick = (): void => {
    if (this.open) {
      this.close(true);
    } else {
      this.openMenu(0);
    }
  };

  private readonly onTriggerKeydown = (event: KeyboardEvent): void => {
    if (hasCommandModifier(event)) return;
    switch (event.key) {
      case 'Enter':
      case ' ':
        event.preventDefault();
        // The press that ran an item is still held when the focus comes back here.
        if (!event.repeat) this.openMenu(0);
        break;
      case 'ArrowDown':
        event.preventDefault();
        this.openMenu(0);
        break;
      case 'ArrowUp':
        event.preventDefault();
        this.openMenu((this.content ? (this.tree?.items(this.content).length ?? 0) : 0) - 1);
        break;
      default:
        break;
    }
  };

  private openMenu(focusIndex: number): void {
    const { content, trigger } = this;
    if (!content || !trigger || this.open) return;
    this.open = true;
    nameFromTrigger(content, trigger);
    setOpenerState(trigger, true);
    setPopoverVisible(content, true);
    this.anchor.start();
    this.disposeOutside ??= listenOutsidePointer(
      (target) => content.contains(target) || trigger.contains(target),
      () => this.close(false)
    );
    this.tree?.openRoot(focusIndex);
  }

  /** Restore focus to the trigger only for keyboard/explicit closes; an outside click should not
   * yank focus back to the trigger (the user is interacting elsewhere). */
  private close(restoreFocus: boolean): void {
    const { content, trigger } = this;
    if (!content || !trigger || !this.open) return;
    this.open = false;
    this.tree?.closeFrom(0);
    setOpenerState(trigger, false);
    setPopoverVisible(content, false);
    this.anchor.stop();
    this.disposeOutside?.();
    this.disposeOutside = null;
    if (restoreFocus) trigger.focus();
  }
}

/** StateBloom's default tag for the menu (the `sb-*` prefix, ADR-0006 §2). A host registers under
 * another tag by passing it to {@link defineMenu}. */
export const MENU_DEFAULT_TAG = 'sb-menu';

/**
 * Register {@link MenuElement} under `tag` (default {@link MENU_DEFAULT_TAG}). Caller-invoked, so
 * importing the module has no registration side-effect and stays tree-shake-safe. Guarded +
 * idempotent via `defineElement`.
 */
export function defineMenu(tag: `${string}-${string}` = resolveTag('menu')): void {
  defineElement(tag, MenuElement);
}

// The default-prefix tag (see `accordion.ts`).
declare global {
  interface HTMLElementTagNameMap {
    'sb-menu': MenuElement;
  }
}
