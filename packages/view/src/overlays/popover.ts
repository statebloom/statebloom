// The headless non-modal popover shell. A behavioral custom element wrapping light-DOM children: a
// `[data-popover-trigger]` and a `[data-popover-content]`. No application coupling, and no module-load
// registration side-effect (which would defeat tree-shaking): callers invoke {@link definePopover}
// explicitly. `show()` and `close()` open and dismiss it from code.
import { stopWaitingForParts, whenPartsArrive } from '../late-parts.js';
import { AnchorController } from '../anchor-controller.js';
import { defineElement, tag as resolveTag } from '../define-element.js';
import { upgradeProperties } from '../upgrade-properties.js';
import { HTMLElementBase } from '../html-element-base.js';
import { choiceValue } from '../invalid-value.js';
import { nameCheck } from '../name-check-gate.js';
import { watchScrollStop } from '../scroll-stop.js';
import type { Dispose } from '../signals.js';
import {
  initPopoverContent,
  listenOutsidePointer,
  nameFromTrigger,
  openedNatively,
  togglePlatformPopover,
} from './popover-visibility.js';
import { hasFocusIn, openLayer } from './dismissable-layers.js';
import { firstTabbable } from './tabbable.js';

/**
 * Feature-detect the Invoker Commands API (`command`/`commandfor`) for the fallback tracked:
 * Baseline `newly` since 2025-12-12, ledger row in `scripts/statebloom-guards/baseline-fallback-expiries.tsv`, ADR-0011.
 *
 * The check probes `command` support, but what it gates here is the plain declarative
 * `popovertarget` attribute, not `command`/`commandfor` themselves. A plain click-to-toggle popover
 * is the case `popovertarget` (the invoker-commands spec's predecessor) already covers (default
 * `popovertargetaction` is `toggle`), so `command="toggle-popover"` would add nothing here.
 * `popovertarget` is part of the Popover API's own Baseline entry (`newly` since 2025-01-27, reaching
 * `widely` 2027-07-27, a year before Invoker Commands does), so gating on the newer, stricter
 * `command` check is conservative: any engine new enough to have `command` is new enough to have
 * `popovertarget` and the `toggle` event this file listens for below. It also keeps one
 * feature-detection strategy for every declarative-invoker adoption, rather than a different probe
 * per attribute.
 */
function supportsInvokerCommands(): boolean {
  return 'command' in HTMLButtonElement.prototype;
}

/** The `aria-haspopup` value for each popup role. Content with another role gets none. */
const HASPOPUP_BY_ROLE: Readonly<Record<string, string>> = {
  alertdialog: 'dialog',
  dialog: 'dialog',
  grid: 'grid',
  listbox: 'listbox',
  menu: 'menu',
  tree: 'tree',
};

/** Where `sb-popover` can put its content, below the trigger (D6). */
const PLACEMENTS = ['bottom', 'bottom-end', 'bottom-start'] as const;

/**
 * Headless non-modal popover. A behavioral custom element wrapping light-DOM children: a
 * `[data-popover-trigger]` and a `[data-popover-content]`. Uses the platform `popover` attribute for
 * top-layer stacking where available, with a deterministic attribute fallback (jsdom). Self-manages
 * open state, click-outside, focus-leaves and Escape light-dismiss, position relative to the
 * trigger, and `aria-expanded`/`aria-controls`. Content without a `role` becomes a `dialog`; a dialog
 * without `aria-label` or `aria-labelledby` is named by the trigger. The trigger's `aria-haspopup`
 * follows the content's role.
 *
 * Content taller than the space beside the trigger scrolls. While it does, it is a Tab stop
 * (`tabindex="0"`, unless it has a `tabindex` of its own), so the keyboard can scroll it.
 *
 * {@link show} and {@link close} do the same from code. Focus returns to this element's
 * `[data-popover-trigger]`, never to whatever control called them. After Escape or {@link close} with
 * the focus in the content the trigger says collapsed at once; the focus returns and the content
 * closes two frames later, which is when the promise of {@link close} resolves.
 *
 * Consumers render the children declaratively; this element wires the behavior on connect. With the
 * browser's own `popover` and `popovertarget` the popover opens before the element is defined too, and
 * stays open when it is:
 *
 * ```html
 * <sb-popover>
 *   <button type="button" data-popover-trigger popovertarget="share-panel">Share</button>
 *   <div id="share-panel" data-popover-content popover>…</div>
 * </sb-popover>
 * ```
 *
 * The `placement` attribute (`bottom`, `bottom-end` or `bottom-start`) says where, relative to the
 * trigger, the content is put. An absent or invalid value is `bottom`, and a change moves open content.
 */
export class PopoverElement extends HTMLElementBase {
  private trigger: HTMLElement | null = null;
  private content: HTMLElement | null = null;
  private open = false;
  /** Set while Escape or `close()` from the content waits to move the focus to the trigger; the content
   * stays until then. */
  private closing: PromiseWithResolvers<void> | null = null;
  private disposeOutside: Dispose | null = null;
  private disposeLayer: Dispose | null = null;
  /** Ends the watch that makes the open content a Tab stop while it scrolls. */
  private disposeScrollStop: Dispose | null = null;
  // Collision-aware anchoring (flip/shift/scroll-reposition) via the owned engine. `host: null`:
  // PopoverElement is a plain element, so it drives start/stop itself (open → `start()`,
  // close/disconnect → `stop()`).
  private readonly anchor = new AnchorController(null, {
    floating: () => this.content,
    placement: () => this.placement,
    reference: () => this.trigger,
  });

  // Behind an accessor, which Svelte needs to write a property of a custom element.
  #placement: (typeof PLACEMENTS)[number] = 'bottom';

  /** Where, relative to the trigger, the content is put. `bottom` for no value or an invalid one. A
   * write moves open content. Not reflected. */
  public get placement(): 'bottom' | 'bottom-end' | 'bottom-start' {
    return this.#placement;
  }

  public set placement(next: 'bottom' | 'bottom-end' | 'bottom-start') {
    // `''` is how a framework clears a property.
    this.#placeAt(next || undefined);
  }

  public static get observedAttributes(): readonly string[] {
    return ['placement'];
  }

  // The field, and no accessor: before the upgrade is done, an own `placement` still shadows it.
  public attributeChangedCallback(_name: string, _old: string | null, value: string | null): void {
    this.#placeAt(value);
  }

  #placeAt(value: unknown): void {
    this.#placement = choiceValue(this, 'placement', value, PLACEMENTS, 'bottom');
    if (this.anchor.active) this.anchor.start();
  }

  public connectedCallback(): void {
    upgradeProperties(this, ['placement']);
    this.trigger = this.querySelector<HTMLElement>('[data-popover-trigger]');
    this.content = this.querySelector<HTMLElement>('[data-popover-content]');
    if (!this.trigger || !this.content) {
      whenPartsArrive(this, () => this.connectedCallback());
      return;
    }
    const opened = openedNatively(this, this.content);
    // `manual` so the browser does not light-dismiss behind our back; we own dismissal below. No
    // `data-state` seed on the content: this primitive writes it there on first open only.
    const id = initPopoverContent(this.content, 'sb-popover', { seedState: false });
    // Reset `open` to match the closed DOM just re-initialized above. Otherwise a disconnect while
    // open (including a lit-html reorder, which is a disconnect+reconnect) leaves `open` stale `true`
    // against the freshly-closed DOM, so the first post-reconnect click runs the close path (a visual
    // no-op, since `setOpen`'s `next === this.open` early-return doesn't trip but the branch it takes
    // is already-closed) instead of opening.
    this.open = false;
    this.trigger.setAttribute('aria-controls', id);
    this.trigger.setAttribute('aria-expanded', 'false');
    this.trigger.setAttribute('data-state', 'closed');
    if (!this.content.hasAttribute('role')) this.content.setAttribute('role', 'dialog');
    this.nameDialog(this.content, this.trigger);
    const haspopup = HASPOPUP_BY_ROLE[this.content.getAttribute('role') ?? ''];
    if (haspopup) this.trigger.setAttribute('aria-haspopup', haspopup);
    else this.trigger.removeAttribute('aria-haspopup');
    // Declarative `popovertarget` as a progressive enhancement, feature-detected per
    // {@link supportsInvokerCommands}'s doc comment. Not both: a real browser dispatches a `click`
    // event and runs the `popovertarget` default action from the same interaction (observed in
    // Chromium via Playwright), so a click listener that also called `setOpen` would double-toggle:
    // opening, then the native default action immediately closing it again (or vice versa). The
    // declarative branch therefore drives all of its open/close bookkeeping off the popover's own
    // native `toggle` event via {@link onContentToggle}, which fires for any triggering mechanism (a
    // `popovertarget` click or keyboard activation, or this element's own script-driven show/hide
    // platform calls below), so the side effects are trigger-mechanism-agnostic rather than
    // duplicated per mechanism.
    if (supportsInvokerCommands()) {
      this.trigger.setAttribute('popovertarget', id);
      this.content.addEventListener('beforetoggle', this.onContentBeforeToggle);
      this.content.addEventListener('toggle', this.onContentToggle);
    } else {
      // One the author wrote for the time before this would toggle a second time.
      this.trigger.removeAttribute('popovertarget');
      this.trigger.addEventListener('click', this.toggle);
    }
    this.addEventListener('focusout', this.onFocusout);
    if (opened) {
      this.setOpen(true);
      if (opened !== this.content) opened.focus();
    }
    // The content takes its name from the trigger.
    nameCheck?.(this, { targets: '[data-popover-trigger]' });
  }

  public disconnectedCallback(): void {
    stopWaitingForParts(this);
    this.trigger?.removeEventListener('click', this.toggle);
    this.content?.removeEventListener('beforetoggle', this.onContentBeforeToggle);
    this.content?.removeEventListener('toggle', this.onContentToggle);
    this.removeEventListener('focusout', this.onFocusout);
    this.unlistenDismiss();
    this.endClosing();
    // Release the scroll/resize listeners `autoUpdate` installs if we're torn down while open.
    this.anchor.stop();
    this.disposeScrollStop?.();
  }

  /**
   * Open the popover as its trigger does, anchored to the trigger. A no-op when the popover is open,
   * or the element is disconnected or lacks its trigger or content.
   */
  public show(): void {
    if (this.isConnected) this.setOpen(true);
  }

  /**
   * Dismiss the popover as an outside press does; a no-op when it is closed. Focus inside the content
   * moves to this element's trigger, whichever control called `close()`: the trigger says collapsed at
   * once, and the focus returns and the content closes two frames later.
   *
   * The promise resolves when the close is over, which is at once unless the focus was in the content.
   * It never rejects. It also resolves when {@link show} or the removal of the element ends a close
   * that was waiting, so after it the popover is open again only if something opened it.
   */
  public close(): Promise<void> {
    const { content, trigger } = this;
    const { activeElement } = this.getRootNode() as Document | ShadowRoot;
    if (trigger && content?.contains(activeElement)) return this.closeToTrigger(trigger);
    this.setOpen(false);
    return Promise.resolve();
  }

  private endClosing(): void {
    this.closing?.resolve();
    this.closing = null;
  }

  private nameDialog(content: HTMLElement, trigger: HTMLElement): void {
    if (content.getAttribute('role') === 'dialog') nameFromTrigger(content, trigger);
  }

  private readonly toggle = (): void => {
    this.setOpen(!this.open);
  };

  // `toggle` fires in a later task, so a press, Escape or focus move made right after the opening
  // activation would be missed if dismissal waited for it. `beforetoggle` fires synchronously.
  private readonly onContentBeforeToggle = (event: ToggleEvent): void => {
    // First, so that an open which a handler of the page cancelled leaves no layer behind that keeps its
    // old place.
    this.unlistenDismiss();
    if (event.newState === 'open') this.listenDismiss();
  };

  private listenDismiss(): void {
    const { content, trigger } = this;
    if (!content || !trigger) return;
    this.disposeLayer ??= openLayer(this.onEscape);
    // Bubble-phase `mousedown`, unlike the other overlays' capture-phase `pointerdown`. Aligning it
    // with the others would be a behavior change.
    this.disposeOutside ??= listenOutsidePointer(
      (target) => content.contains(target) || trigger.contains(target),
      () => this.setOpen(false),
      { capture: false, event: 'mousedown' }
    );
  }

  private unlistenDismiss(): void {
    this.disposeLayer?.();
    this.disposeLayer = null;
    this.disposeOutside?.();
    this.disposeOutside = null;
  }

  // The browser's own `toggle` event on the popover: fires after a native `popovertarget`
  // activation opens/closes it (declarative branch only; see the `supportsInvokerCommands` guard
  // above). `event.newState` is a plain `string` per lib.dom (`'open' | 'closed'` isn't a literal
  // union in the DOM types), hence the string comparison rather than a switch.
  private readonly onContentToggle = (event: ToggleEvent): void => {
    this.applyOpenState(event.newState === 'open');
    // `closeToTrigger` took it away.
    if (!this.closing) this.trigger?.setAttribute('popovertarget', this.content!.id);
  };

  // Script-driven open/close: `show()`/`close()`, the imperative fallback's click handler, and
  // Escape/outside-dismiss in both branches (a `manual`-state popover never light-dismisses on its own, so this element must
  // drive those two paths itself regardless of how it was opened). Calls the platform
  // `showPopover`/`hidePopover` itself, then applies the same bookkeeping {@link onContentToggle}
  // applies for a natively-triggered change. In the declarative branch this also provokes a second,
  // later native `toggle` event (the platform call fires one like any other): harmless, because
  // {@link applyOpenState}'s `next === this.open` guard has already made the state change and turns
  // that echo into a no-op.
  private setOpen(next: boolean): void {
    const { content, trigger } = this;
    if (!content || !trigger) return;
    if (next === this.open) {
      if (next && this.closing) {
        // `show()` in the frames in which it is closing: it stays open.
        this.endClosing();
        trigger.setAttribute('aria-expanded', 'true');
        if (supportsInvokerCommands()) trigger.setAttribute('popovertarget', content.id);
      }
      // A dismissal before `toggle` arrived: the platform popover is open, `open` still `false`.
      // Closing it turns the queued `toggle` into a no-op.
      if (!next && content.matches(':popover-open')) togglePlatformPopover(content, false);
      return;
    }
    togglePlatformPopover(content, next);
    this.applyOpenState(next);
  }

  // The bookkeeping side effects shared by every triggering mechanism: imperative click, native
  // `popovertarget` activation (via {@link onContentToggle}), Escape, and outside-dismiss. Kept apart
  // from the platform `showPopover`/`hidePopover` calls in {@link setOpen} so the declarative branch
  // can run the same logic without re-invoking those platform calls (the browser already did).
  private applyOpenState(next: boolean): void {
    const { content, trigger } = this;
    if (!content || !trigger || next === this.open) {
      return;
    }
    this.open = next;
    this.endClosing();
    trigger.setAttribute('aria-expanded', String(next));
    // ADR-0008 styling seam: the open/closed state as a valued `data-state` on both nodes.
    const state = next ? 'open' : 'closed';
    trigger.setAttribute('data-state', state);
    content.setAttribute('data-state', state);
    if (next) {
      this.nameDialog(content, trigger);
      content.hidden = false;
      // Collision-aware anchoring; tracks the trigger on scroll/resize until closed.
      this.anchor.start();
      // In a menu, listbox, grid or tree the items take focus and scroll it.
      const popup = HASPOPUP_BY_ROLE[content.getAttribute('role') ?? ''];
      if (!popup || popup === 'dialog') this.disposeScrollStop = watchScrollStop(content);
      this.listenDismiss();
      // Move focus to the first Tab stop inside the content on open (the same test DialogElement
      // uses, `tabbable.ts`), so keyboard users land somewhere useful. Non-modal, so unlike
      // DialogElement there's no forced fallback to a close button: content without any Tab stop
      // (the common case: a short explanatory string) leaves focus wherever it already was
      // (typically the trigger).
      firstTabbable(content)?.focus();
    } else {
      content.hidden = true;
      this.anchor.stop();
      this.disposeScrollStop?.();
      this.unlistenDismiss();
    }
  }

  // Focus moving from the trigger or the content to anything outside both closes the panel, so a
  // keyboard user who tabs past it does not leave it open over the controls they move to (the same
  // rule as `select.ts`). Focus moving to nothing, or to an element that contains this one, keeps it
  // open: that is a click on something inside that takes no focus (the content's text, or in Safari
  // any button or link), which hands focus to the nearest focusable ancestor (a `<main
  // tabindex="-1">`, a `<dialog>`) or to nowhere, or the window losing focus. Tab never lands on an
  // ancestor. The outside-press listener covers a press elsewhere on the page. Focus is not moved:
  // it is already where the user sent it.
  private readonly onFocusout = (event: FocusEvent): void => {
    const { content, trigger } = this;
    const next = event.relatedTarget as Node | null;
    // The outside listener is installed from `beforetoggle` on, so it also covers the time before
    // `toggle` sets `open`.
    if (!this.disposeOutside || !content || !trigger || next === null || next.contains(this))
      return;
    if (content.contains(next) || trigger.contains(next)) return;
    this.setOpen(false);
  };

  // APG: Escape closes the topmost layer only (`dismissable-layers.ts`). This one acts only while focus
  // is on the trigger, inside the content, or on nothing (a click on the content's text, or a browser
  // that does not focus a clicked button), so a modal dialog on top, or an unrelated field (clearing a
  // search box), keeps its Escape. Focus returns to the trigger.
  private readonly onEscape = (): boolean => {
    const { content, trigger } = this;
    if (!content || !trigger) return false;
    // An app's `beforetoggle` handler can cancel the open: that Escape is not ours to claim.
    if (!this.open && !content.matches(':popover-open')) return false;
    if (!hasFocusIn(this, trigger, content)) return false;
    this.closeToTrigger(trigger);
    return true;
  };

  // Closes and returns the focus to the trigger. A browser tells a screen reader of the focus at once
  // and of a new state with the next frame, so with both together the reader says "expanded" for the
  // trigger. And it takes the state of a button with `popovertarget` from the popover, whatever
  // `aria-expanded` is. So the trigger first gives up the attribute and says collapsed, two frames
  // later it takes the focus, and then the content goes.
  private closeToTrigger(trigger: HTMLElement): Promise<void> {
    if (this.closing) return this.closing.promise;
    const { activeElement } = this.getRootNode() as Document | ShadowRoot;
    // Before `toggle` arrived the trigger does not say expanded yet.
    if (!this.open || trigger.contains(activeElement)) {
      this.setOpen(false);
      trigger.focus();
      return Promise.resolve();
    }
    const closing = (this.closing = Promise.withResolvers<void>());
    trigger.removeAttribute('popovertarget');
    trigger.setAttribute('aria-expanded', 'false');
    requestAnimationFrame(() =>
      requestAnimationFrame(() => {
        // Something else closed it, opened it again or removed it.
        if (this.closing !== closing) return;
        trigger.focus();
        this.setOpen(false);
      })
    );
    return closing.promise;
  }
}

/** StateBloom's default tag for the popover (the `sb-*` prefix, ADR-0006 §2). A host registers under
 * another tag by passing it to {@link definePopover}. */
export const POPOVER_DEFAULT_TAG = 'sb-popover';

/**
 * Register {@link PopoverElement} under `tag` (default {@link POPOVER_DEFAULT_TAG}). Caller-invoked,
 * so importing the module has no registration side-effect and stays tree-shake-safe. Guarded +
 * idempotent via `defineElement`.
 */
export function definePopover(tag: `${string}-${string}` = resolveTag('popover')): void {
  defineElement(tag, PopoverElement);
}

// The default-prefix tag (see `accordion.ts`).
declare global {
  interface HTMLElementTagNameMap {
    'sb-popover': PopoverElement;
  }
}
