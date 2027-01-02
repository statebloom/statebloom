// The headless tooltip shell: an owned, headless, accessible tooltip. Built as a behavioral custom
// element over light-DOM children (same shape as PopoverElement): a consumer renders the trigger +
// content declaratively and this element wires the behavior on connect. No styling of its own;
// appearance is the consumer's, keyed off the ADR-0008 `data-state` seam. No application coupling:
// registration is the caller-invoked {@link defineTooltip} helper rather than a module-load
// side-effect, which would defeat tree-shaking.
//
// WAI-ARIA APG "Tooltip": the content has `role="tooltip"`; the trigger is linked via
// `aria-describedby`. It shows on both pointer hover and keyboard focus (a shortcut hint must be
// reachable without a mouse). It stays open while the trigger has focus or the pointer is over the
// trigger or content, and hides once neither holds, or on Escape (WCAG 2.2 SC 1.4.13 Persistent).
// A tooltip never takes focus and never traps it (it is not a dialog), so there is no focus
// management beyond leaving the trigger's focus untouched.
import { stopWaitingForParts, whenPartsArrive } from '../late-parts.js';
import { AnchorController, type Placement } from '../anchor-controller.js';
import { defineElement, tag as resolveTag } from '../define-element.js';
import { nameCheck } from '../name-check-gate.js';
import { upgradeProperties } from '../upgrade-properties.js';
import { HTMLElementBase } from '../html-element-base.js';
import type { Dispose } from '../signals.js';
import { answerEscape, openLayer } from './dismissable-layers.js';
import { parsePlacement } from './placement.js';
import { initPopoverContent, setPopoverVisible } from './popover-visibility.js';

/**
 * Grace period (ms) between the pointer leaving the trigger or the content and the tooltip actually
 * closing (WCAG 2.2 SC 1.4.13 Hoverable). The `AnchorController` below is constructed with
 * `offset: 6`, i.e. a 6px gap the pointer must cross when travelling from the trigger onto the
 * content; at ordinary cursor speeds that crossing takes single-digit milliseconds, so this constant
 * is not "how long the pixel gap takes" but "how much slack to give a pointer that is slow,
 * imprecise, or briefly overshoots": the population SC 1.4.13 exists to protect (screen
 * magnification, large pointers, motor-control differences). 200ms sits mid-range of the ~100-300ms
 * window other hoverable-tooltip implementations converge on: long enough to be forgiving, short
 * enough that an intentional leave-and-look-elsewhere doesn't read as a stuck tooltip. Only a
 * pointer leaving starts this delay: a blur with no pointer involved closes at once.
 */
const HOVER_CLOSE_GRACE_MS = 200;

/**
 * Headless tooltip element. Light-DOM contract:
 *
 * ```html
 * <sb-tooltip placement="top">
 *   <button type="button" data-tooltip-trigger aria-label="Save">💾</button>
 *   <div data-tooltip-content>Save plan · ⌘S</div>
 * </sb-tooltip>
 * ```
 *
 * `placement` (`top` default, any floating-ui placement) sets the preferred side; the owned anchor
 * engine flips/shifts it into view. The content is styled by the consumer off `[data-state='open']`.
 * The content is positioned again when `placement` changes while it is open.
 */
export class TooltipElement extends HTMLElementBase {
  private trigger: HTMLElement | null = null;
  private content: HTMLElement | null = null;
  private open = false;
  private disposeLayer: Dispose | null = null;
  // Behind an accessor, which Svelte needs to write a property of a custom element.
  #placement: Placement = 'top';
  // SC 1.4.13 Hoverable: pending close scheduled by a pointer leaving the trigger or content.
  // Non-null exactly while a `hideFromPointer`-scheduled close is in flight.
  private closeTimer: ReturnType<typeof setTimeout> | null = null;
  /** Which of the trigger and content the pointer is over. */
  private readonly hovered = new Set<EventTarget>();

  private readonly anchor = new AnchorController(null, {
    floating: () => this.content,
    // Tooltips sit closer to their trigger than menus/popovers do.
    offset: 6,
    placement: () => this.placement,
    reference: () => this.trigger,
  });

  /** The preferred side of the trigger. `top` for no value or one that is no placement. A write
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
    this.#placement = parsePlacement(this, value, 'top');
    if (this.anchor.active) this.anchor.start();
  }

  public connectedCallback(): void {
    upgradeProperties(this, ['placement']);
    this.trigger = this.querySelector<HTMLElement>('[data-tooltip-trigger]');
    this.content = this.querySelector<HTMLElement>('[data-tooltip-content]');
    if (!this.trigger || !this.content) {
      whenPartsArrive(this, () => this.connectedCallback());
      return;
    }
    const id = initPopoverContent(this.content, 'sb-tooltip', { role: 'tooltip' });
    // Reset `open` to match the closed DOM just re-initialized above. Otherwise a disconnect while
    // open (including a lit-html reorder, which is a disconnect+reconnect) leaves `open` stale `true`
    // against the freshly-closed DOM, so the first post-reconnect show is a no-op (`setOpen`'s
    // `next === this.open` guard trips because both sides read `true`).
    this.open = false;
    this.hovered.clear();
    // Additive describedby: preserve any the consumer already set, appending this tooltip's id. Guard
    // against re-adding our own id: on reconnect `id` is unchanged (`this.content.id` persists), so a
    // naive append would duplicate it every disconnect/reconnect cycle.
    const existing = this.trigger.getAttribute('aria-describedby');
    const tokens = existing ? existing.split(/\s+/).filter(Boolean) : [];
    if (!tokens.includes(id)) {
      this.trigger.setAttribute('aria-describedby', existing ? `${existing} ${id}` : id);
    }

    this.trigger.addEventListener('pointerenter', this.showFromPointer);
    this.trigger.addEventListener('pointerleave', this.hideFromPointer);
    this.trigger.addEventListener('focus', this.show);
    this.trigger.addEventListener('blur', this.hideFromBlur);
    this.trigger.addEventListener('keydown', this.onKeydown);
    // The content itself also participates in the pointer contract: SC 1.4.13 requires the pointer
    // to be movable onto the additional content without it disappearing, so re-entering the content
    // cancels any pending close the trigger's `pointerleave` scheduled, and leaving the content
    // (without having re-entered the trigger) schedules the same graced close.
    this.content.addEventListener('pointerenter', this.showFromPointer);
    this.content.addEventListener('pointerleave', this.hideFromPointer);
    // The tooltip describes the trigger and does not name it.
    nameCheck?.(this, { targets: '[data-tooltip-trigger]' });
  }

  public disconnectedCallback(): void {
    stopWaitingForParts(this);
    this.trigger?.removeEventListener('pointerenter', this.showFromPointer);
    this.trigger?.removeEventListener('pointerleave', this.hideFromPointer);
    this.trigger?.removeEventListener('focus', this.show);
    this.trigger?.removeEventListener('blur', this.hideFromBlur);
    this.trigger?.removeEventListener('keydown', this.onKeydown);
    this.content?.removeEventListener('pointerenter', this.showFromPointer);
    this.content?.removeEventListener('pointerleave', this.hideFromPointer);
    this.disposeLayer?.();
    this.disposeLayer = null;
    this.cancelClose();
    this.anchor.stop();
  }

  // SC 1.4.13 Persistent: focus and hover each keep the tooltip open, so losing one closes it only
  // when the other is absent too.
  private readonly show = (): void => {
    this.cancelClose();
    this.setOpen(true);
  };

  // A pending close means the pointer has just left and may be crossing to the content; that timer
  // decides. Otherwise, with no pointer on either element, close at once.
  private readonly hideFromBlur = (): void => {
    if (this.hovered.size === 0 && this.closeTimer === null) {
      this.setOpen(false);
    }
  };

  // Entering the trigger or content cancels any pending close and (re)shows; leaving either
  // schedules a graced close, so the pointer can travel across the anchor gap onto the content (SC
  // 1.4.13 Hoverable). Focus is read when the timer fires, as it can move during the grace period.
  private readonly showFromPointer = (event: Event): void => {
    this.hovered.add(event.currentTarget!);
    this.show();
  };

  private readonly hideFromPointer = (event: Event): void => {
    this.hovered.delete(event.currentTarget!);
    this.cancelClose();
    this.closeTimer = setTimeout(() => {
      this.closeTimer = null;
      const root = this.trigger!.getRootNode() as Document | ShadowRoot;
      if (root.activeElement !== this.trigger) {
        this.setOpen(false);
      }
    }, HOVER_CLOSE_GRACE_MS);
  };

  private readonly cancelClose = (): void => {
    if (this.closeTimer !== null) {
      clearTimeout(this.closeTimer);
      this.closeTimer = null;
    }
  };

  // On the trigger, so that an open tooltip gets the key before the handlers of the elements around it.
  private readonly onKeydown = (event: KeyboardEvent): void => {
    if (this.open) answerEscape(event);
  };

  // While the tooltip is open, also with the focus elsewhere: Escape must dismiss a hover-opened one
  // (WCAG 1.4.13).
  private readonly onEscape = (event: KeyboardEvent): boolean => {
    // Escape dismisses the tooltip without moving focus off the trigger (APG). Focus stays put so the
    // user can immediately re-trigger or tab onward. Also cancel any pending pointer-driven close so a
    // stale timer can't fire and close a tooltip that has since been reopened.
    event.stopPropagation();
    this.cancelClose();
    this.setOpen(false);
    return true;
  };

  private setOpen(next: boolean): void {
    const { content } = this;
    if (!content || next === this.open) {
      return;
    }
    this.open = next;
    setPopoverVisible(content, next);
    if (next) {
      this.disposeLayer = openLayer(this.onEscape);
      this.anchor.start();
    } else {
      this.disposeLayer?.();
      this.disposeLayer = null;
      this.anchor.stop();
      // Hidden content cannot be hovered, and an engine may send it no `pointerleave`.
      this.hovered.delete(content);
    }
  }
}

/** StateBloom's default tag for the tooltip (the `sb-*` prefix, ADR-0006 §2). A host registers under
 * another tag by passing it to {@link defineTooltip}. */
export const TOOLTIP_DEFAULT_TAG = 'sb-tooltip';

/**
 * Register {@link TooltipElement} under `tag` (default {@link TOOLTIP_DEFAULT_TAG}). Caller-invoked,
 * so importing the module has no registration side-effect and stays tree-shake-safe. Guarded +
 * idempotent via `defineElement`.
 */
export function defineTooltip(tag: `${string}-${string}` = resolveTag('tooltip')): void {
  defineElement(tag, TooltipElement);
}

// The default-prefix tag (see `accordion.ts`).
declare global {
  interface HTMLElementTagNameMap {
    'sb-tooltip': TooltipElement;
  }
}
