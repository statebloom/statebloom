// The headless toaster shell: a plain `HTMLElement` + lit-html that renders a top-right stack of
// transient notices pushed through the framework-free {@link subscribeToasts} bus. Rationale (the
// speech routing, rejected alternatives) is in packages/view/DESIGN.md.
//
// Accessibility:
//   - A toast is spoken once, through `announce()`, when it becomes visible: an error assertively, a
//     success politely. A live region inserted together with its text is often silent, so no toast is
//     one: each is `role="status"` with `aria-live="off"`. None is `role="alert"`, because Chromium
//     raises an alert event for that role whatever `aria-live` says, which would speak it twice.
//   - The live regions are mounted when the toaster connects, long before the first toast's text.
//   - A toast with an action is announced with the action's label after its message, so the user
//     learns there is one. A persistent toast is announced with its message alone, so a paired
//     durable surface announcing the same text within `ANNOUNCE_DEDUPE_WINDOW_MS` collapses with it.
//   - The stack container has no `aria-live`; its `aria-keyshortcuts` exposes the F6 key below.
//   - Every toast has a keyboard-focusable dismiss button, so notices never trap or need a pointer.
//   - Its buttons are at least 24 CSS px square (SC 2.5.8) and a long message wraps inside the toast.
//
// Timers (WCAG 2.2.1). A toast's timer stops on hover, on keyboard focus inside it, and while a touch or
// pen is on it or lifted less than `TOUCH_GRACE_MS` ago; those holds restart the full duration. It also
// stops while the document is hidden and then goes on with the time it had left.
//
// Keyboard (WCAG 2.1.1, 2.2.1, 2.4.3):
//   - F6 moves focus to the newest toast's first button while at least one toast is shown, and
//     remembers where focus was. F6 again, or Escape inside the stack, puts focus back there. Focus
//     that enters the stack some other way (Tab) records the element it came from the same way.
//   - A toast with an action and every `error` toast stay until dismissed (no timer), unless the
//     toast has an explicit `duration`; a `persistent` toast ignores even that. A success toast
//     without an action expires after the toaster's `duration` attribute, `AUTO_DISMISS_MS` without
//     one, or stays until dismissed too when that is `off`.
//   - Dismissing or actioning a toast that holds focus moves focus to the next visible toast's first
//     button, else back to the remembered element, else to the `main` landmark, else leaves it on
//     `<body>`. Hosted in a modal dialog, focus never leaves the dialog: an element outside it is not
//     a target, and the dialog itself is the fallback.
//
// Focus not obscured (WCAG 2.4.11). When the stack hides more than half of the control that shows
// keyboard focus, it moves to the bottom of the viewport (or back to the top). When it would hide more
// than half of it at both edges, it is also capped at half the viewport and scrolls: the two bands then
// do not overlap, so at one of them at least half of the control shows. It stays at the edge it moved
// to until the last toast is gone. The page's scroll container is never touched.
//
// Modal dialogs. While a modal `<dialog>` opened by `DialogElement` is open, everything outside it
// is inert and (Chromium, VoiceOver) outside the accessibility tree, so the toaster moves into the
// topmost open modal dialog (`open-modals.ts`) and back to its original position once none is open:
//   - A relocation keeps the toaster's state. Its callbacks do nothing during one, so every timer
//     keeps running as it was (no restart, no extension) and no toast is dropped or shown twice.
//     Hover and focus holds carry over, except that a DOM move drops focus from the moved subtree, so
//     a toast that held focus resumes as if focus had left it.
//   - A relocation never calls `focus()`: the overlay places focus before the stack moves in, and
//     restores it after the stack moves out. The remembered focus origin is dropped by a move.
//   - While hosted, the stack is a `popover="manual"` shown in the top layer, so it is laid out
//     against the viewport whatever the dialog's `transform` (a drawer's slide) or `overflow`.
//     Without the Popover API it stays a fixed element inside the dialog (ADR-0011 ledger row
//     `popover`).
//   - Removed together with its hosting dialog, it goes back home; removed by the app, it stays
//     removed. Moved by the app while hosted, its new place becomes its home.
//
// Motion (`overlay-motion.ts`, ADR-0049). A toast fades in from the edge the stack is at and leaves the
// same way, and the toasts that stay slide to their new place:
//   - A dismissed toast leaves the queue, the stack's layout and the keyboard order at once. Its element
//     then fades out in the place it had, `inert` and without the attributes that name a toast, so the
//     toast behind it takes input and nothing waits for it. It keeps `data-toast-type`, which styles it.
//   - A stack that moves to the other edge, off a focused control, jumps: it would slide over the page.
//
// The aria-labels come from the message catalog (`messages.ts`); registration is the caller-invoked
// {@link defineToaster} helper, not a module-load side-effect.
import { html, nothing } from 'lit-html';
import { processValue, render } from '../render.js';
import { repeat } from '../repeat.js';
import { defineElement, tag as resolveTag } from '../define-element.js';
import { HTMLElementBase } from '../html-element-base.js';
import { numberValue } from '../invalid-value.js';
import { subscribeOpenModals, topmostOpenModal } from '../open-modals.js';
import {
  MAX_BUFFERED_TOASTS,
  subscribeToastRetractions,
  subscribeToasts,
  type ToastMessage,
} from './toast.js';
import {
  InstanceMessages,
  messageSource,
  type MessageSource,
  type ToasterMessages,
} from '../messages.js';
import { upgradeProperties } from '../upgrade-properties.js';
import { focusTransiently } from '../transient-focus.js';
import { canAnimate, playEnter, playExit, playReflow } from './overlay-motion.js';
import { togglePlatformPopover } from './popover-visibility.js';
import { announce, mountAnnouncer } from '../announcer.js';

const toasterText: MessageSource<ToasterMessages> = /* @__PURE__ */ messageSource({
  toaster: { dismiss: 'Dismiss', region: 'Notifications' },
});

/** Auto-dismiss delay for a success toast without an action or an explicit duration, when the
 * toaster's `duration` attribute does not set one. */
const AUTO_DISMISS_MS = 5000;

/** How long after a touch or pen lifts a toast's timer stays paused, so a user who tapped it to read
 * it is not cut off the instant the finger leaves the screen. */
const TOUCH_GRACE_MS = 3000;

/** How many ids of repeated toasts a toaster keeps for `toast.retract`; the oldest is dropped first. */
const MAX_REPEAT_IDS = 1000;

/** Where a toast comes from and goes to: the edge of the viewport the stack is at, a gutter away. */
const originAt = (bottom: boolean): string => `translateY(${bottom ? '' : '-'}1rem)`;

/** A toast on screen, in viewport coordinates. */
interface PlacedToast {
  readonly element: HTMLElement;
  /** The top it shows at, which is not that of its place while it moves. */
  readonly shownTop: number;
  /** The top of the place it has in the stack. */
  readonly top: number;
}

/** The length that the ranges `a1`–`a2` and `b1`–`b2` share. */
const overlap = (a1: number, a2: number, b1: number, b2: number): number =>
  Math.max(0, Math.min(a2, b2) - Math.max(a1, b1));

/** Whether a toast has no auto-dismiss timer whatever the toaster's `duration` is: a `persistent`
 * one, or, without an explicit `duration`, an `error` toast or one with an action (a user needs time
 * to read and reach those). */
function staysUntilDismissed(toast: ToastMessage): boolean {
  if (toast.persistent) return true;
  if (toast.duration !== undefined) return false;
  return toast.type === 'error' || toast.action !== undefined;
}

/** Whether `toast` says and does the same as `queued`, so that a user needs only one of them. */
function isRepeat(queued: ToastMessage, toast: ToastMessage): boolean {
  return (
    queued.message === toast.message &&
    queued.type === toast.type &&
    queued.duration === toast.duration &&
    queued.persistent === toast.persistent &&
    !queued.action &&
    !toast.action
  );
}

// Inline declarations on the hosted stack that undo the UA `[popover]` rule (`inset: 0`,
// `margin: auto`, a border and padding, `overflow: auto`, `Canvas` colors), so its classes lay it
// out in the top layer exactly as at home. Inline rather than classes: they apply only while hosted.
const TOP_LAYER_RESET: readonly (readonly [property: string, value: string])[] = [
  ['background-color', 'transparent'],
  ['border', '0'],
  ['bottom', 'auto'],
  ['color', 'inherit'],
  ['inset-inline-start', 'auto'],
  ['margin', '0'],
  ['overflow', 'visible'],
  ['padding', '0'],
];

// The success/error surface classes, kept with the element (like the forms subpath's `formClasses`).
//
// `forced-colors:` additions: a sighted forced-colors user needs a signal other than color to tell
// error from success, since both tones' `-soft*` colors collapse to the same system colors. `border-style` is not color-adjusted; `dotted` (error, the more
// severe case, paired with the `underline` on its action link so error stays visually "busier" than
// success) vs `dashed` (success) survives forced-colors without touching `background-color`/`color`.
const TYPE_CLASS: Record<ToastMessage['type'], string> = {
  error:
    'sb:border-danger-soft-border sb:bg-danger-soft sb:text-danger-soft-text sb:forced-colors:border-dotted',
  success:
    'sb:border-success-soft-border sb:bg-success-soft sb:text-success-soft-text sb:forced-colors:border-dashed',
};

/**
 * Headless toaster: a plain `HTMLElement` + lit-html that renders a stack of transient notices
 * pushed through the framework-free {@link subscribeToasts} bus.
 *
 * At most one toast is rendered: `this.toasts[0]` is the visible one, everything behind it is
 * a FIFO queue waiting its turn, except that a front that never expires lets one queued toast show
 * alongside it (see `visibleToasts`). This cap bounds how much of the page the stack covers. The stack
 * is at the top of the viewport and moves to the bottom when it would hide the control that has
 * keyboard focus (see the file header). A toast's timer/announcement starts only once it becomes visible
 * (`activate`, via `syncVisible` from `add`, `dismiss` and reconnect), never while merely queued, so
 * a duration doesn't run out before a toast is ever shown.
 *
 * A toast without an action that equals one in the queue joins it: one toast, one announcement, one
 * dismissal, and the ids of both retract it. At most 20 toasts wait, persistent ones not counted; the
 * oldest is dropped.
 *
 * ```html
 * <sb-toaster duration="10000"></sb-toaster>
 * <sb-toaster duration="off"></sb-toaster>
 * ```
 *
 * `duration`, an attribute and a property, is how long a success toast without an action stays, in
 * milliseconds (a positive number, default 5000), or `off` to keep it until the user dismisses it. It
 * can change at any time, for example from a user setting. An explicit `duration` on a toast wins over it, and a toast that stays until dismissed ignores it.
 */
export class ToasterElement extends HTMLElementBase {
  public static get observedAttributes(): readonly string[] {
    return ['duration'];
  }

  private readonly instanceMessages = new InstanceMessages(toasterText, () => {
    if (this.isConnected) this.requestRender();
  });
  private toasts: ToastMessage[] = [];
  /** The id of each toast that joined an equal one, with the id of that one. */
  private readonly repeats = new Map<number, number>();
  #duration: number | 'off' = AUTO_DISMISS_MS;
  /** Running auto-dismiss timers, with the time each ends at (to keep the remainder while hidden). */
  private readonly timers = new Map<
    number,
    { readonly endsAt: number; readonly handle: ReturnType<typeof setTimeout> }
  >();
  /** Milliseconds left on timers stopped because the document is hidden; they resume where they were. */
  private readonly suspended = new Map<number, number>();
  /** Toasts a touch or pen is on, or lifted from less than {@link TOUCH_GRACE_MS} ago. */
  private readonly touched = new Set<number>();
  private readonly touchGrace = new Map<number, ReturnType<typeof setTimeout>>();
  /** Ids whose timer/announcement already started: `syncVisible` activates a toast the first time it
   * is visible and never twice. */
  private readonly activated = new Set<number>();
  private unsubscribe: (() => void) | null = null;
  private unsubscribeRetract: (() => void) | null = null;
  private unsubscribeOpenModals: (() => void) | null = null;
  /** The open modal dialog the toaster was moved into; `null` while it is in none. */
  private host: HTMLDialogElement | null = null;
  /** Where the toaster was before the first open modal dialog took it; `null` while it is in none. */
  private home: { readonly next: ChildNode | null; readonly parent: ParentNode } | null = null;
  /** Set while {@link relocate} moves this element, so the callbacks the move runs leave its state
   * alone. */
  private relocating = false;
  /** The element that held focus before it entered the stack (`null`: none, or it was `<body>`). */
  private origin: HTMLElement | null = null;
  /** Set while this element moves focus itself, so `handleFocusIn` keeps {@link origin}. */
  private movingFocus = false;
  /** Whether the document-level F6 and focus listeners are attached (while a toast is visible). */
  private listening = false;
  /** Whether the stack is at the bottom of the viewport, off a focused control near the top. */
  private atBottom = false;
  /** Whether the stack is capped at half the viewport, because uncapped it hides the focused control
   * at both edges. */
  private capped = false;
  /** Reports the focused control getting under the stack with no focus change (a scroll, a dialog
   * sliding in). */
  private focusObserver: IntersectionObserver | null = null;

  /** How long a success toast without an action stays, in milliseconds, or `off`. 5000 for no value
   * or one that is neither. Not reflected. */
  public get duration(): number | 'off' {
    return this.#duration;
  }

  public set duration(next: number | 'off') {
    this.#setDuration(next);
  }

  /** Overrides the built-in text for this element. */
  public get messages(): Partial<ToasterMessages> | undefined {
    return this.instanceMessages.override;
  }

  public set messages(messages: Partial<ToasterMessages> | undefined) {
    this.instanceMessages.override = messages;
  }

  public connectedCallback(): void {
    if (this.relocating) return;
    upgradeProperties(this, ['duration', 'messages']);
    // Before the first toast's text, and before this element follows a modal (see the file header).
    mountAnnouncer();
    // `disconnectedCallback` clears every timer but keeps the queue, so a move by the app (disconnect
    // + connect, unlike a relocation) must re-arm the visible toasts' timers or they stay forever and
    // stall the queue. They keep their `activated` mark, so none is announced a second time.
    for (const toast of this.visibleToasts()) this.startTimer(toast);
    this.unsubscribe = subscribeToasts(this.add);
    // A persistent toast's underlying condition can resolve programmatically (e.g. a retry succeeds)
    // without the user clicking dismiss: wire the retraction channel to the same `dismiss` path the
    // dismiss button uses, so both routes stay in lockstep (clear timer, remove from the render list,
    // re-render).
    this.unsubscribeRetract = subscribeToastRetractions((id) =>
      this.dismiss(this.repeats.get(id) ?? id)
    );
    this.instanceMessages.connect();
    this.unsubscribeOpenModals = subscribeOpenModals(this.followOpenModal);
    document.addEventListener('visibilitychange', this.handleVisibilityChange);
    // A `duration` changed while disconnected can have exposed another toast.
    this.syncVisible();
    this.requestRender();
    // Connected while a modal is already open.
    this.followOpenModal();
  }

  // The field, and no accessor: before the upgrade is done, an own `duration` still shadows it.
  public attributeChangedCallback(_name: string, _old: string | null, value: string | null): void {
    this.#setDuration(value);
  }

  /** The visible toasts that follow `duration` start over with the new one. */
  #setDuration(value: unknown): void {
    this.#duration =
      value === 'off' ? 'off' : numberValue(this, 'duration', value, AUTO_DISMISS_MS, true);
    if (this.unsubscribe === null) return; // Not connected: connecting reads it.
    for (const toast of this.visibleToasts()) {
      if (toast.duration === undefined) this.resumeTimer(toast);
    }
    this.syncVisible();
    this.requestRender();
  }

  public disconnectedCallback(): void {
    if (this.relocating) return;
    // Still inside the dialog hosting it: that dialog left the document, not the toaster itself. It
    // goes to the next open modal or home instead of being lost.
    if (this.host !== null && this.parentNode === this.host) {
      this.followOpenModal();
      return;
    }
    // Removed or moved by the app: a reconnect while a modal is open records the new place as home.
    this.host = null;
    this.home = null;
    this.teardown();
  }

  /** Drops what a connected toaster holds (subscriptions, timers); the queue stays for a reconnect. */
  private teardown(): void {
    this.unsubscribe?.();
    this.unsubscribe = null;
    this.unsubscribeRetract?.();
    this.unsubscribeRetract = null;
    this.unsubscribeOpenModals?.();
    this.unsubscribeOpenModals = null;
    this.instanceMessages.disconnect();
    document.removeEventListener('visibilitychange', this.handleVisibilityChange);
    for (const { handle } of this.timers.values()) {
      clearTimeout(handle);
    }
    this.timers.clear();
    this.suspended.clear();
    for (const grace of this.touchGrace.values()) clearTimeout(grace);
    this.touchGrace.clear();
    this.touched.clear();
    this.hovered.clear();
    this.focused.clear();
    this.origin = null;
    this.setListening(false);
    // `host` is `null` on every path here, so this drops a top-layer promotion: a stack reconnected
    // with no modal open would otherwise stay hidden as an unopened popover.
    this.syncTopLayer();
  }

  /** Keeps the toaster inside the topmost open modal dialog while one is open, and puts it back where
   * it was once none is. */
  private readonly followOpenModal = (raised = false): void => {
    const modal = topmostOpenModal();
    if (modal) {
      const parent = this.parentNode;
      if (parent === modal) {
        const stack = raised ? this.stack() : null;
        if (stack) {
          // Showing it again is what puts it above the dialog.
          togglePlatformPopover(stack, false);
          this.syncTopLayer();
        }
        return;
      }
      if (this.home === null && parent !== null) this.home = { next: this.nextSibling, parent };
      this.host = modal;
      this.relocate(modal, null);
    } else if (this.home) {
      const { next, parent } = this.home;
      this.host = null;
      this.home = null;
      this.relocate(parent, next?.parentNode === parent ? next : null);
    }
  };

  /** Moves the toaster without the disconnect/connect work a move runs (see the file header). */
  private relocate(parent: ParentNode, before: ChildNode | null): void {
    const focusWasInside = this.contains(document.activeElement);
    this.origin = null;
    this.relocating = true;
    parent.insertBefore(this, before);
    this.relocating = false;
    if (!this.isConnected) {
      // Its home left the document while a modal hosted it: the end state of never having moved.
      this.teardown();
      return;
    }
    // The move dropped focus from a toast without a `focusout` in some engines; release its hold.
    if (focusWasInside && !this.contains(document.activeElement)) {
      for (const toast of this.visibleToasts()) {
        if (this.focused.delete(toast.id)) this.resumeTimer(toast);
      }
    }
    this.syncTopLayer();
  }

  /** While hosted, shows the stack in the top layer, laid out against the viewport rather than the
   * dialog: a drawer's slide leaves a `transform` on its `<dialog>`, which would otherwise be the
   * stack's containing block. At home it drops the popover again. `manual`: never light-dismissed,
   * and showing it closes no other popover; no toast carries `autofocus`, so showing takes no focus.
   * Without the Popover API the stack stays a fixed element inside the dialog (ADR-0011 ledger row
   * `popover`, which deletes this check). */
  private syncTopLayer(): void {
    const stack = this.stack();
    if (stack === null || typeof stack.showPopover !== 'function') return;
    if (this.host !== null) {
      stack.setAttribute('popover', 'manual');
      for (const [property, value] of TOP_LAYER_RESET) stack.style.setProperty(property, value);
      // A move hides a showing popover, so it is shown again after every relocation.
      togglePlatformPopover(stack, true);
    } else if (stack.hasAttribute('popover')) {
      togglePlatformPopover(stack, false);
      stack.removeAttribute('popover');
      stack.removeAttribute('style');
    }
  }

  /** How long a toast stays, or `null` when it has no timer. */
  private autoDismissAfter(toast: ToastMessage): number | null {
    if (staysUntilDismissed(toast)) return null;
    if (toast.duration !== undefined) return toast.duration;
    return this.#duration === 'off' ? null : this.#duration;
  }

  /**
   * The toasts currently rendered, in queue order. Normally only the front. A front with no timer
   * never expires, so under strict FIFO it would starve every later toast of both visibility and
   * announcement: while one heads the queue, the first queued toast that has a timer is shown
   * alongside it. With `duration="off"` a plain success has no timer either; it and a toast that
   * stays until dismissed show beside each other, so neither kind holds up the other. Never more than
   * two. A toast that stays until dismissed and is queued behind one with a timer waits its turn.
   */
  private visibleToasts(): readonly ToastMessage[] {
    const front = this.toasts[0];
    if (!front) return [];
    if (this.autoDismissAfter(front) !== null) return [front];
    const stays = staysUntilDismissed(front);
    const beside = this.toasts.find(
      (toast) => this.autoDismissAfter(toast) !== null || staysUntilDismissed(toast) !== stays
    );
    return beside ? [front, beside] : [front];
  }

  /** Activates (timer / announcement) every visible toast that has not been activated yet. */
  private syncVisible(): void {
    for (const toast of this.visibleToasts()) {
      if (!this.activated.has(toast.id)) {
        this.activated.add(toast.id);
        this.activate(toast);
      }
    }
  }

  private readonly add = (toast: ToastMessage): void => {
    const same = this.toasts.find((queued) => isRepeat(queued, toast));
    if (same) {
      this.repeats.set(toast.id, same.id);
      if (this.repeats.size > MAX_REPEAT_IDS) {
        this.repeats.delete(this.repeats.keys().next().value!);
      }
      // It is news again, so it gets its full time. Not while another toast waits for it to go: a loop
      // would keep that one from the screen.
      if (this.visibleToasts().length === this.toasts.length) this.resumeTimer(same);
      return;
    }
    this.toasts = [...this.toasts, toast];
    const visible = this.visibleToasts();
    const waiting = this.toasts.filter((queued) => !queued.persistent && !visible.includes(queued));
    if (waiting.length > MAX_BUFFERED_TOASTS) {
      this.dismiss(waiting[0]!.id);
      return;
    }
    // A toast queued behind the visible one activates later, once it becomes visible.
    this.syncVisible();
    this.requestRender();
  };

  /** Starts a just-exposed toast's timer/announcement: called once, exactly when a toast becomes
   * visible, never while it is still queued behind another. */
  private readonly activate = (toast: ToastMessage): void => {
    const { action, message, persistent, type } = toast;
    announce(action && !persistent ? `${message} ${action.label}` : message, {
      politeness: type === 'error' ? 'assertive' : 'polite',
    });
    this.startTimer(toast);
  };

  private readonly dismiss = (id: number): void => {
    // Where focus must go afterwards, decided before the toast leaves: only a dismissal of the toast
    // that holds focus moves it (a timer expiring on another toast leaves focus alone).
    const heldAt = this.visibleIndexHoldingFocus(id);
    this.toasts = this.toasts.filter((toast) => toast.id !== id);
    this.clearTimer(id);
    this.activated.delete(id);
    this.hovered.delete(id);
    this.focused.delete(id);
    this.endTouch(id);
    for (const [repeat, kept] of this.repeats) {
      if (kept === id) this.repeats.delete(repeat);
    }
    // Dismissing a visible toast exposes the next queued one (if any): activate it now, not when it
    // was originally queued.
    this.syncVisible();
    this.requestRender();
    if (heldAt !== -1) this.settleFocus(heldAt);
  };

  /** The index in {@link visibleToasts} of toast `id` when focus is inside it, else -1. */
  private visibleIndexHoldingFocus(id: number): number {
    const active = document.activeElement;
    if (active === null || !this.contains(active)) return -1;
    if (active.closest('[data-toast-id]')?.getAttribute('data-toast-id') !== String(id)) return -1;
    return this.visibleToasts().findIndex((toast) => toast.id === id);
  }

  /** After the toast at visible position `index` held focus and left: the toast now at (else before)
   * that position, else where focus was before the stack was entered. */
  private settleFocus(index: number): void {
    const visible = this.visibleToasts();
    const next = visible[Math.min(index, visible.length - 1)];
    const button = next ? this.firstButtonOf(next.id) : null;
    if (button) this.moveFocus(button);
    else this.restoreFocus();
  }

  private firstButtonOf(id: number): HTMLElement | null {
    return this.querySelector<HTMLElement>(`[data-toast-id="${id}"] button`);
  }

  private moveFocus(
    target: HTMLElement,
    focus: (target: HTMLElement) => void = (el) => el.focus()
  ): void {
    this.movingFocus = true;
    try {
      focus(target);
    } finally {
      this.movingFocus = false;
    }
  }

  /** Whether focus is now on an element outside this toaster (neither `<body>` nor a toast). */
  private focusIsOutside(): boolean {
    const active = document.activeElement;
    return active !== null && active !== document.body && !this.contains(active);
  }

  /** Puts focus back where it was before the stack was entered; when that is gone, unreachable
   * (outside the modal hosting the stack) or refuses focus, on the hosting dialog, else the `main`
   * landmark, else leaves it on `<body>`. */
  private restoreFocus(): void {
    const origin = this.origin;
    this.origin = null;
    const host = this.host;
    if (
      origin !== null &&
      origin.isConnected &&
      !this.contains(origin) &&
      (host === null || host.contains(origin))
    ) {
      this.moveFocus(origin);
      if (this.focusIsOutside()) return;
    }
    const fallback = host ?? document.querySelector<HTMLElement>('main, [role="main"]');
    if (fallback !== null) {
      this.moveFocus(fallback, focusTransiently);
      if (this.focusIsOutside()) return;
    }
    (document.activeElement as HTMLElement | null)?.blur();
  }

  /** F6 (and Escape inside the stack): in when focus is outside, back out when it is inside. */
  private readonly handleShortcut = (event: KeyboardEvent): void => {
    if (event.key !== 'F6' || event.defaultPrevented) return;
    if (event.ctrlKey || event.altKey || event.metaKey) return;
    if (this.contains(document.activeElement)) {
      event.preventDefault();
      this.restoreFocus();
      return;
    }
    const newest = this.visibleToasts().at(-1);
    const button = newest ? this.firstButtonOf(newest.id) : null;
    if (button === null) return;
    event.preventDefault();
    const active = document.activeElement;
    this.origin = active === null || active === document.body ? null : (active as HTMLElement);
    this.moveFocus(button);
  };

  private readonly handleStackKeydown = (event: KeyboardEvent): void => {
    if (event.key !== 'Escape' || event.defaultPrevented) return;
    // The stack may sit in a modal dialog: Escape here leaves the stack, it does not close the dialog.
    event.preventDefault();
    event.stopPropagation();
    this.restoreFocus();
  };

  private setListening(on: boolean): void {
    if (on === this.listening) return;
    this.listening = on;
    if (on) {
      document.addEventListener('keydown', this.handleShortcut);
      document.addEventListener('focusin', this.keepFocusVisible, true);
      window.addEventListener('resize', this.keepFocusVisible);
    } else {
      document.removeEventListener('keydown', this.handleShortcut);
      document.removeEventListener('focusin', this.keepFocusVisible, true);
      window.removeEventListener('resize', this.keepFocusVisible);
      this.focusObserver?.disconnect();
      // The next toast starts at the top again.
      this.atBottom = false;
      this.capped = false;
    }
  }

  /** Moves the stack off the control that shows keyboard focus, and watches for it to get under the
   * stack again. */
  private readonly keepFocusVisible = (): void => {
    this.placeStack();
    this.focusObserver?.disconnect();
    const control = this.focusedControl();
    if (control === null) return;
    const { bottom, left, right, top } = this.stack()!.getBoundingClientRect();
    // Styles of the page hold the stack in place: observing would report the same overlap for ever.
    if (this.hiddenShare(control, top, bottom) > 0.5) return;
    const { clientHeight, clientWidth } = document.documentElement;
    this.focusObserver = new IntersectionObserver(
      (entries) => {
        if (entries.at(-1)!.intersectionRatio >= 0.5 && this.placeStack()) this.keepFocusVisible();
      },
      {
        // The root is the viewport cut down to the stack's box.
        root: document,
        rootMargin: `${-top}px ${right - clientWidth}px ${bottom - clientHeight}px ${-left}px`,
        threshold: 0.5,
      }
    );
    this.focusObserver.observe(control);
  };

  /** Chooses the stack's edge and cap for the focused control; returns whether either changed. */
  private placeStack(): boolean {
    const control = this.focusedControl();
    let { atBottom } = this;
    let capped = false;
    if (control !== null) {
      const stack = this.stack()!;
      const viewport = document.documentElement.clientHeight;
      const box = stack.getBoundingClientRect();
      const inset = atBottom ? viewport - box.bottom : box.top;
      const hidden = (bottom: boolean, height: number): number => {
        const top = bottom ? viewport - inset - height : inset;
        return this.hiddenShare(control, top, top + height);
      };
      // The height without the cap, also while it is capped.
      const height = stack.scrollHeight;
      if (hidden(atBottom, height) > 0.5) {
        atBottom = !atBottom;
        if (hidden(atBottom, height) > 0.5) {
          capped = true;
          const half = viewport / 2 - inset;
          atBottom = hidden(true, half) < hidden(false, half);
        }
      }
    }
    if (atBottom === this.atBottom && capped === this.capped) return false;
    this.atBottom = atBottom;
    this.capped = capped;
    render(this.template(), this);
    return true;
  }

  private stack(): HTMLElement | null {
    return this.querySelector<HTMLElement>('[role="region"]');
  }

  /** The element outside the stack that shows keyboard focus; `null` for one without a box. */
  private focusedControl(): Element | null {
    const active = document.activeElement;
    if (active === null || this.contains(active) || !active.matches(':focus-visible')) return null;
    const { height, width } = active.getBoundingClientRect();
    return height * width > 0 ? active : null;
  }

  /** How much of the part of `control` inside the viewport a stack from `top` to `bottom` hides (0 to
   * 1); `NaN`, which is not more than any share, when no part of it is inside. */
  private hiddenShare(control: Element, top: number, bottom: number): number {
    const box = control.getBoundingClientRect();
    const stack = this.stack()!.getBoundingClientRect();
    const { clientHeight, clientWidth } = document.documentElement;
    return (
      (overlap(box.left, box.right, stack.left, stack.right) *
        overlap(box.top, box.bottom, top, bottom)) /
      (overlap(box.left, box.right, 0, clientWidth) * overlap(box.top, box.bottom, 0, clientHeight))
    );
  }

  /** Starts (or restarts) a toast's auto-dismiss timer, for `duration` ms or else its configured
   * duration; a toast with none gets no timer (not "a very long one"). While the document is hidden
   * it only records the time, to run once it is visible. */
  private readonly startTimer = (
    toast: ToastMessage,
    duration: number | null = this.autoDismissAfter(toast)
  ): void => {
    this.clearTimer(toast.id);
    if (duration === null) return;
    if (document.visibilityState === 'hidden') {
      this.suspended.set(toast.id, duration);
      return;
    }
    this.timers.set(toast.id, {
      endsAt: Date.now() + duration,
      handle: setTimeout(() => this.dismiss(toast.id), duration),
    });
  };

  private readonly clearTimer = (id: number): void => {
    const timer = this.timers.get(id);
    if (timer !== undefined) {
      clearTimeout(timer.handle);
      this.timers.delete(id);
    }
    this.suspended.delete(id);
  };

  // A background tab does not show its toasts, so their timers stop while the document is hidden and
  // go on with the time they had left (unlike a hover, which restarts the full duration).
  private readonly handleVisibilityChange = (): void => {
    if (document.visibilityState === 'hidden') {
      const now = Date.now();
      for (const [id, { endsAt, handle }] of this.timers) {
        clearTimeout(handle);
        this.suspended.set(id, Math.max(0, endsAt - now));
      }
      this.timers.clear();
      return;
    }
    const waiting = [...this.suspended];
    this.suspended.clear();
    for (const [id, remaining] of waiting) {
      const toast = this.toasts.find((candidate) => candidate.id === id);
      if (toast) this.startTimer(toast, remaining);
    }
  };

  // A touch or pen press on a toast holds it like a hover does: the hold ends TOUCH_GRACE_MS after the
  // last lift. A mouse press is covered by hover.
  private readonly handlePointerDown = (toast: ToastMessage, event: PointerEvent): void => {
    if (event.pointerType !== 'touch' && event.pointerType !== 'pen') return;
    clearTimeout(this.touchGrace.get(toast.id));
    this.touchGrace.delete(toast.id);
    this.touched.add(toast.id);
    this.clearTimer(toast.id);
  };

  private readonly handlePointerUp = (toast: ToastMessage): void => {
    if (!this.touched.has(toast.id)) return;
    clearTimeout(this.touchGrace.get(toast.id));
    this.touchGrace.set(
      toast.id,
      setTimeout(() => {
        this.endTouch(toast.id);
        this.resumeTimer(toast);
      }, TOUCH_GRACE_MS)
    );
  };

  private endTouch(id: number): void {
    clearTimeout(this.touchGrace.get(id));
    this.touchGrace.delete(id);
    this.touched.delete(id);
  }

  // Pause on hover: hovering a toast clears its pending dismissal so a user reading (or reaching for
  // an action button) isn't cut off; leaving restarts the full configured duration rather than
  // tracking remaining time, the common toast UX pattern. Keyboard focus inside the toast (a user who
  // tabbed to its action) holds it the same way (WCAG 2.2.1 Timing Adjustable); the timer restarts
  // only once neither the pointer nor focus is on it. A touch is no hover, and mouse events cannot tell:
  // after a tap an engine sends `mouseenter`, and no `mouseleave` until something else is tapped (#758).
  private readonly hovered = new Set<number>();
  private readonly focused = new Set<number>();

  private readonly handlePointerEnter = (id: number, event: PointerEvent): void => {
    if (event.pointerType === 'touch') return;
    this.hovered.add(id);
    this.clearTimer(id);
  };

  private readonly handlePointerLeave = (toast: ToastMessage): void => {
    this.hovered.delete(toast.id);
    this.resumeTimer(toast);
  };

  private readonly handleFocusIn = (id: number, event: FocusEvent): void => {
    this.focused.add(id);
    this.clearTimer(id);
    // Focus arriving from outside the stack (Tab, a click, a script) records where it came from, so
    // dismissing the toast can return there. This element's own moves keep the origin they set.
    const from = event.relatedTarget as HTMLElement | null;
    if (!this.movingFocus && (from === null || !this.contains(from))) this.origin = from;
  };

  private readonly handleFocusOut = (toast: ToastMessage, event: FocusEvent): void => {
    const toastHost = event.currentTarget as HTMLElement;
    const next = event.relatedTarget as Node | null;
    if (next !== null && toastHost.contains(next)) return;
    this.focused.delete(toast.id);
    this.resumeTimer(toast);
  };

  private resumeTimer(toast: ToastMessage): void {
    if (this.hovered.has(toast.id) || this.focused.has(toast.id) || this.touched.has(toast.id)) {
      return;
    }
    // Guards a leave/focus-out event racing an already-completed dismissal: only visible toasts can
    // fire this handler, but the event could land after the toast is no longer visible.
    if (this.visibleToasts().some((visible) => visible.id === toast.id)) this.startTimer(toast);
  }

  private readonly requestRender = (): void => {
    const before = this.placedToasts();
    const wasAtBottom = this.atBottom;
    render(this.template(), this);
    this.setListening(this.isConnected && this.visibleToasts().length > 0);
    if (this.listening) this.keepFocusVisible();
    this.animateFrom(before, wasAtBottom);
  };

  /** The toasts in the stack by id, those on their way out left out. */
  private placedToasts(): ReadonlyMap<string, PlacedToast> {
    const placed = new Map<string, PlacedToast>();
    const stack = this.stack();
    if (stack === null) return placed;
    const origin = stack.getBoundingClientRect().top - stack.scrollTop;
    for (const element of stack.querySelectorAll<HTMLElement>('[data-toast-id]')) {
      placed.set(element.dataset['toastId']!, {
        element,
        top: origin + element.offsetTop,
        shownTop: element.getBoundingClientRect().top,
      });
    }
    return placed;
  }

  /** Plays what a render changed: the toasts that came, left and moved since `before`. */
  private animateFrom(before: ReadonlyMap<string, PlacedToast>, wasAtBottom: boolean): void {
    const stack = this.stack();
    if (stack === null || !this.isConnected || !canAnimate(stack)) return;
    const after = this.placedToasts();
    for (const [id, { element, top }] of after) {
      const previous = before.get(id);
      if (previous === undefined) {
        playEnter(element, originAt(this.atBottom));
      } else if (this.atBottom === wasAtBottom && Math.abs(previous.top - top) >= 1) {
        playReflow(element, previous.shownTop - top);
      }
    }
    for (const [id, { element, top }] of before) {
      if (!after.has(id)) this.playToastExit(stack, element, top, wasAtBottom);
    }
  }

  /** Puts the removed `toast` back where it was, out of the flow, until it has faded out. */
  private playToastExit(
    stack: HTMLElement,
    toast: HTMLElement,
    top: number,
    bottom: boolean
  ): void {
    toast.inert = true;
    for (const name of ['aria-live', 'data-testid', 'data-toast-id', 'role']) {
      toast.removeAttribute(name);
    }
    const origin = stack.getBoundingClientRect().top - stack.scrollTop;
    toast.style.setProperty('position', 'absolute');
    toast.style.setProperty('inset-inline', '0');
    toast.style.setProperty('top', `${top - origin}px`);
    // Under the toast that takes its place: two texts over each other cannot be read.
    toast.style.setProperty('z-index', '-1');
    // Before the nodes lit-html renders there.
    stack.prepend(toast);
    const remove = (): void => toast.remove();
    playExit(toast, originAt(bottom)).finished.then(remove, remove);
  }

  private template() {
    // WCAG 2.2 SC 2.4.11 Focus Not Obscured: the stack anchors to the inline end with its width
    // clamped to the viewport's gutters. `w-[calc(100%-2rem)]` (viewport width minus both 1rem
    // gutters), capped by `max-w-sm`, keeps the box inside the viewport at every width; `w-full` with
    // a single inline inset would resolve `width: 100%` against the viewport, so below `max-w-sm`
    // (384px) the start edge runs off-screen (at a 320px viewport: x=-16 → 289).
    //
    // Do not "simplify" this to `inset-x-4`/`inset-inline-4`: with both inline insets set,
    // `width: auto`, and a `max-width` cap, the box is over-constrained, and CSS resolves that by
    // ignoring the inline-end inset, which moves the whole stack to the top inline-start on any
    // viewport wider than 416px (`left:16 right:400` at a 1280px LTR viewport). One inline inset plus
    // an explicit width is the whole trick.
    //
    // RTL: `end-4` (`inset-inline-end`) anchors the stack to the inline end of the document, visually
    // right in LTR and visually left in RTL, which is where notifications conventionally sit in an RTL
    // locale. In a real browser: LTR 1280px → `left:880 right:1264` (384px wide, inline-end
    // anchored), LTR 320px → `left:16 right:304`, RTL 1280px → `left:16 right:400`, RTL 320px →
    // `left:16 right:304`; every box is fully inside the viewport. No check in this repository
    // asserts these boxes: `pnpm check:gallery` opens the gallery's toasts left to right at 1280px
    // only, for axe and target size. See design-system-authoring.md's "Focus not obscured" section for
    // why the stack moves, and §5j for the RTL posture.
    //
    // The classes that move and cap the stack are `!important` to win over the inline
    // `TOP_LAYER_RESET` of a hosted stack.
    return html`
      <div
        class="sb:pointer-events-none sb:fixed sb:end-4 sb:top-4 sb:z-toast sb:flex sb:print:hidden sb:w-[calc(100%-2rem)] sb:max-w-sm sb:flex-col sb:gap-2 ${
          this.atBottom ? 'sb:top-auto! sb:bottom-4!' : ''
        } ${this.capped ? 'sb:max-h-[calc(50%-1rem)] sb:overflow-y-auto!' : ''}"
        role="region"
        aria-keyshortcuts="F6"
        aria-label=${this.instanceMessages.text.region}
        @keydown=${this.handleStackKeydown}
      >
        ${repeat(
          this.visibleToasts(),
          (toast) => toast.id,
          (toast) => processValue(this.toastTemplate(toast), undefined)
        )}
      </div>
    `;
  }

  // Both buttons are `border-0 bg-transparent` and take the toast's font (`font-[inherit] text-sm`).
  // Without a CSS reset a `<button>` keeps the browser's button face (mid-grey under a dark
  // `color-scheme`) and the UA font (Arial 13.33px) rather than the toast's. The dismiss glyph is
  // the toast's full text colour: dimmed to 70% it fell below 3:1 against the success toast in the
  // Catppuccin Latte theme.
  // Both are at least `--sb-target-min` high, which does not shrink with the density; the dismiss glyph also gets the width floor, the
  // action's label clears it through its own width.
  private toastTemplate(toast: ToastMessage) {
    return html`
      <div
        class="sb:pointer-events-auto sb:flex sb:items-start sb:justify-between sb:gap-3 sb:rounded-control sb:border ${
          TYPE_CLASS[toast.type]
        } sb:px-4 sb:py-3 sb:text-sm sb:shadow-toast"
        data-testid="toast"
        data-toast-id=${toast.id}
        ?data-toast-persistent=${toast.persistent}
        data-toast-type=${toast.type}
        role="status"
        aria-live="off"
        @pointerenter=${(event: PointerEvent) => this.handlePointerEnter(toast.id, event)}
        @pointerleave=${() => this.handlePointerLeave(toast)}
        @pointerdown=${(event: PointerEvent) => this.handlePointerDown(toast, event)}
        @pointerup=${() => this.handlePointerUp(toast)}
        @pointercancel=${() => this.handlePointerUp(toast)}
        @focusin=${(event: FocusEvent) => this.handleFocusIn(toast.id, event)}
        @focusout=${(event: FocusEvent) => this.handleFocusOut(toast, event)}
      >
        <span class="sb:min-w-0 sb:break-words">${toast.message}</span>
        <span class="sb:flex sb:shrink-0 sb:items-center sb:gap-2">
          ${
            toast.action
              ? html`<button
                  class="sb:inline-flex sb:min-h-[var(--sb-target-min,24px)] sb:items-center sb:rounded-control sb:border-0 sb:bg-transparent sb:px-2 sb:py-1 sb:font-[inherit] sb:text-sm sb:font-medium sb:underline sb:underline-offset-2 sb:hover:no-underline sb:active:translate-y-px sb:active:no-underline"
                  type="button"
                  @click=${() => this.runAction(toast)}
                >
                  ${toast.action.label}
                </button>`
              : nothing
          }
          <button
            aria-label=${this.instanceMessages.text.dismiss}
            class="sb:inline-flex sb:min-h-[var(--sb-target-min,24px)] sb:min-w-[var(--sb-target-min,24px)] sb:items-center sb:justify-center sb:rounded-control sb:border-0 sb:bg-transparent sb:p-1 sb:font-[inherit] sb:text-sm sb:text-current sb:active:translate-y-px"
            type="button"
            @click=${() => this.dismiss(toast.id)}
          >
            ✕
          </button>
        </span>
      </div>
    `;
  }

  // The action is one-shot: runs the callback then always dismisses the toast.
  private runAction(toast: ToastMessage): void {
    toast.action?.onClick();
    this.dismiss(toast.id);
  }
}

/** StateBloom's default tag for the toaster (the `sb-*` prefix, ADR-0006 §2). A host registers under
 * another tag by passing it to {@link defineToaster}. */
export const TOASTER_DEFAULT_TAG = 'sb-toaster';

/**
 * Register {@link ToasterElement} under `tag` (default {@link TOASTER_DEFAULT_TAG}). Caller-invoked,
 * so importing the module has no registration side-effect and stays tree-shake-safe. Guarded +
 * idempotent via `defineElement`.
 */
export function defineToaster(tag: `${string}-${string}` = resolveTag('toaster')): void {
  defineElement(tag, ToasterElement);
}

// The default-prefix tag (see `accordion.ts`).
declare global {
  interface HTMLElementTagNameMap {
    'sb-toaster': ToasterElement;
  }
}
