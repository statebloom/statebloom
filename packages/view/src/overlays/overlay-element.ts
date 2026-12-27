// The headless modal-overlay shell: a plain `HTMLElement` + lit-html over a native `<dialog>` opened
// with `showModal()`. Focus trap (`showModal` plus a trap that moves focus on every Tab), initial focus
// and focus restore with a fallback, Escape/backdrop close (gated by `dismissable`), `role="dialog"` +
// `aria-labelledby`/`aria-describedby`. Rationale for each rule below is in packages/view/DESIGN.md.
//
// The close button's label comes from the message catalog (`messages.ts`); registration is the
// caller-invoked {@link defineOverlay} helper.
//
// Small-viewport containment:
//   - The height cap is unconditional (no width breakpoint) and set as an inline `max-height`
//     through the CSSOM (never a `style` attribute, which a strict `style-src` CSP blocks): one
//     `dvh` value minus `env(safe-area-inset-*, 0px)`, or `100dvh` for a full-height
//     `inline-start`/`inline-end` drawer. There is no `vh` fallback; see DESIGN.md.
//     Tailwind classes cannot express the composed `calc()`/`min()` value.
//   - `overflow-y-auto` is on `[data-overlay-content]`, not the `<dialog>`: the dialog is a flex
//     column of a `shrink-0` header and a `flex-1 min-h-0 overflow-y-auto` content region. `min-h-0`
//     is required, or the region overflows the cap instead of scrolling.
//   - When the header leaves the region less than `MIN_REGION_HEIGHT`, `data-overlay-stacked` makes
//     the dialog the one scroller and the header scrolls with the body.
//   - The content region has `tabindex="0"` so it is keyboard-scrollable. It is one of the stops the
//     focus trap moves through (it re-reads them, `tabbable.ts`, on every Tab keydown) but never the
//     initial-focus target. It is an unnamed group: when focus lands inside a named one, VoiceOver
//     says that name and leaves out the dialog's role and message (#453).
//   - The close button keeps a fixed `h-8 w-8` (32×32 px) hit area, above the WCAG 2.2 SC 2.5.8
//     24×24 minimum. Do not loosen it to `min-h`/`min-w`.
//   - `flex`/`flex-col` are gated behind `open:` (`[open]`): a bare `.flex` class outranks the UA's
//     `dialog { display: none; }` and keeps a closed dialog laid out and hit-testable.
//
// Exit-animation seam. Because of the `[open]` gating, `close()` hides the surface at once, so an
// exit animation goes through {@link OverlayConfiguration.beforeClose}: an optional, opaque async
// hook `handleClose()` awaits before closing (`drawer()` in `@statebloom/ui` owns its keyframes).
// `handleClose`/`finishClose` keep an explicit no-hook branch so overlays that do not opt in close on
// the same synchronous tick as the dismissal.
//
// Open modal dialogs. A dialog opened with `showModal()` is recorded in `open-modals.ts` from the
// moment focus is inside it until it closes by any route (`finishClose`, a native close, `dispose()`,
// removal while open). The toast stack and the announcer's live regions follow the topmost entry,
// since everything outside it is inert. The non-modal fallback (no `showModal`) records nothing.
import { html, nothing } from 'lit-html';
// The optional `role` binding below uses `ifDefined`, not `?? nothing` (the idiom used for the
// `aria-describedby` binding beside it), because `role`'s value type is a closed union: lit-analyzer's
// `no-incompatible-type-binding` rule type-checks an attribute binding against the DOM's `AriaRole`
// union and rejects `Symbol(nothing)` there, while it understands `ifDefined` as "the attribute is
// omitted when the value is undefined". Runtime behavior is identical: `ifDefined` returns `nothing`
// for `undefined`, which removes the attribute.
import { ifDefined } from 'lit-html/directives/if-defined.js';
// The package's own batching `render()` wrapper, not lit-html's raw export; the same `render` exported
// via the `@statebloom/view` barrel.
import { render } from '../render.js';
import { defineElement, tag as resolveTag } from '../define-element.js';
import { upgradeProperties } from '../upgrade-properties.js';
import { HTMLElementBase } from '../html-element-base.js';
import { focusTransiently } from '../transient-focus.js';
import { addOpenModal, removeOpenModal, topmostOpenModal } from '../open-modals.js';
import { firstTabbable, isTabbable, nextTabStop, tabOrder } from './tabbable.js';
import {
  InstanceMessages,
  messageSource,
  type MessageSource,
  type OverlayMessages,
} from '../messages.js';

const overlayText: MessageSource<OverlayMessages> = /* @__PURE__ */ messageSource({
  overlay: { close: 'Close dialog' },
});

/** Width presets for the modal surface: the naming spine's `sm`/`md`/`lg` scale with the same
 * meaning as every other `size`, plus one larger step, `xl`, for a dialog or drawer that holds a
 * whole form or table. `guides/design_system_authoring.md` §1 allows extending the scale outward
 * this way (`icon()`'s `xs` is the other case); a step is never renamed. */
export type OverlaySize = 'sm' | 'md' | 'lg' | 'xl';

/**
 * Placement of the modal surface. Absent/`'center'` renders the centered surface; consumers that never
 * set it get the centered class string and inline height cap unchanged.
 *
 * The three edge values compose a slide-in drawer: `'inline-start'`/`'inline-end'` are writing-
 * direction-relative (not physical left/right). They are placed with Tailwind's logical `start-0`/
 * `end-0` inset utilities, so they mirror under `dir="rtl"` for free (design_system_authoring.md §5j
 * rule 1). `'block-end'` anchors to the physical bottom edge; the block axis never mirrors under `dir`
 * (§5j rule 4), so a physical anchor needs no logical counterpart. `@statebloom/ui`'s `drawer()` is the
 * only intended caller of the three edge values; see packages/ui/DESIGN.md, "drawer.ts", for why one primitive
 * with an anchor axis covers this rather than a separate Drawer/Sheet split, and for the direction-
 * aware enter animation the resting position above does not by itself provide (`transform:
 * translateX()` is a physical operation the cascade cannot mirror, unlike a logical inset).
 */
export type OverlayPlacement = 'block-end' | 'center' | 'inline-end' | 'inline-start';

export interface OverlayConfiguration {
  /**
   * Optional async seam run before the dialog closes. When this field is absent the entire close path
   * (`dialog.close()`, the `overlay-close` event, `onClose()`, focus restore) executes on the same
   * synchronous tick as the dismissal that triggered it, with no `await` anywhere in between. Only a
   * caller that supplies a hook reaches the deferred branch.
   *
   * Why it exists: `dialog.close()` drops the `open` attribute, and the surface's display utilities
   * are `[open]`-gated (see this module's header for the UA-specificity reason), so the instant it
   * runs the surface is `display: none`. Closing synchronously leaves no paint window in which an
   * overlay could animate its exit (the `AnimatePresence`-equivalent contract in
   * design_system_authoring.md §5c: "exit completes, then the node leaves"). Awaiting the hook holds
   * the dialog open, painted, and focus-trapped for the hook's whole duration, then closes it in the
   * usual order.
   *
   * Opaque by design: this element knows nothing about animation; it awaits a promise the caller
   * supplies. That keeps the layering intact: `@statebloom/ui`'s `drawer()` plays its exit keyframes
   * through `AnimationController` (the single Motion One import site) from its own layer, so no
   * animation engine is pushed down into `@statebloom/view`'s overlay shell, and no overlay that does
   * not ask for motion acquires any.
   *
   * A rejection is swallowed and the close proceeds: a failed exit animation must never strand an
   * overlay open. The hook is invoked at most once per close: the dialog stays interactive while it
   * runs, so a second Escape/backdrop/close-button during that window is ignored rather than starting
   * a second exit. One edge is not policed: a caller that calls {@link dispose} (e.g. an
   * `openOverlay` handle's `destroy()`) during a pending hook still gets its `onClose` fired when the
   * hook settles, because `dispose()`'s "tear down without firing onClose" contract does not cover an
   * in-flight hook; callers' teardown is idempotent, so the extra call is inert.
   *
   * Skipped for a close that does not pass through the element: a `<form method="dialog">`
   * submission or outside script calling `dialog.close()` has already hidden the surface, so the
   * element completes the close at once without the hook. A browser-forced Escape (a `cancel` event
   * that is not cancelable) still runs the hook, because it arrives while the dialog is open. A
   * native close that lands while the hook is pending completes when the hook settles, once.
   */
  beforeClose?: () => Promise<void> | void;
  /** Content placed inside the dialog body. The overlay never renders a framework island into this node. */
  content: Node;
  /** Optional subtitle rendered under the title and wired as the dialog's `aria-describedby`. */
  description?: string;
  /**
   * When false, backdrop clicks do not close the overlay and Escape is prevented while the browser
   * allows it. Default true.
   *
   * Browsers let a page veto Escape on a modal `<dialog>` only once per user activation: after
   * repeated Escape presses they fire `cancel` as non-cancelable and close the dialog themselves.
   * The overlay treats that browser-forced close as a close: it releases the scroll lock, dispatches
   * `overlay-close`, calls {@link OverlayConfiguration.onClose} and restores focus, and does not
   * re-open.
   */
  dismissable?: boolean;
  /**
   * Where focus goes when the dialog closes (or is removed while open) and the element that was
   * focused before it opened is no longer in the document or cannot take focus: a "Delete"
   * confirmation opened from the row it deletes, an invoker that re-rendered. Called at that moment,
   * so it can return an element that exists only after the change. When it is absent, returns
   * nothing, or the element it returns cannot take focus, focus goes to the page's main landmark
   * (the first `<main>` or `[role="main"]`, given `tabindex="-1"` until it loses focus when it has no
   * `tabindex`), without scrolling. A page with no main landmark leaves focus on `<body>`.
   */
  fallbackFocus?: () => HTMLElement | null | undefined;
  /**
   * The element inside `content` that receives focus when the dialog opens, for example the safe
   * action of an alert dialog whose first button is the destructive one. Without it, focus goes to
   * an element in `content` with the `autofocus` attribute, else to the first Tab stop in `content`,
   * else to the close button. An `initialFocus` that cannot take focus falls through to the same
   * order.
   *
   * A text field whose `value` was set gets the focus two frames after the dialog opened, so that
   * VoiceOver reads the dialog first. In Safari its caret is then at the start of the value. To choose
   * the caret or a selection, set it before the dialog opens.
   */
  initialFocus?: HTMLElement;
  /**
   * Called once after the dialog closes by any route: the header button, Escape (including a
   * browser-forced close of a `dismissable: false` overlay), the backdrop, or a native close the
   * element did not start (a `<form method="dialog">` submission, script calling `dialog.close()`).
   * Not called by {@link OverlayElement.dispose} or by removing the element while open.
   *
   * Caller convention (nothing does this automatically). `finishClose` only closes the inner `<dialog>`; it never
   * removes `this` (the overlay host element) from the DOM. Every caller must call the
   * open-function's returned handle's `destroy()` from inside this callback (e.g.
   * `onClose: () => { handle.destroy(); ... }`), or the `<sb-overlay>` element and its live
   * `registerMountedOverlay` locale subscription outlive the visual dismissal, invisibly, because the
   * dialog itself looks closed. `dialog()` and `drawer()` in `@statebloom/ui` follow this pattern.
   *
   * The node is not auto-removed here because `OverlayElement` supports reopening the same instance
   * after a natural (non-`destroy()`) close: reassigning `configuration` on an element whose dialog
   * is not open re-triggers `openDialog()` (see the `closing` reset in {@link handleClose} and
   * `overlay-element.a11y.test.ts`'s "closes again through the hook after the same instance is
   * reopened" test). Auto-removing the node in `finishClose` would detach it from `document.body`,
   * and `dialog.showModal()` on a disconnected element throws `InvalidStateError` in real browsers,
   * turning a reopen into a crash instead of a leak.
   */
  onClose: () => void;
  /** Placement of the modal surface. Omit for the centered surface; see {@link OverlayPlacement} for
   * the full contract. */
  placement?: OverlayPlacement;
  /**
   * Explicit ARIA role for the modal surface. A native `<dialog>` opened with `showModal()` already
   * exposes the implicit `dialog` role, so when this field is absent no `role` attribute is rendered
   * at all; consumers that never set it get unchanged output.
   *
   * Pass `'alertdialog'` for a message that interrupts the user's workflow and requires a response
   * (WAI-ARIA APG). That pattern also expects an accessible description, so pair it with
   * {@link OverlayConfiguration.description}; `@statebloom/ui`'s `alertDialog()` enforces that pairing
   * at the type level. `'dialog'` is accepted for callers that prefer the role stated explicitly; it
   * renders the same semantics the native element already implies.
   */
  role?: 'alertdialog' | 'dialog';
  /** Width preset. Default `md`. */
  size?: OverlaySize;
  /** Optional `data-testid` placed on the `<dialog>` for E2E/contract selection. */
  testId?: string;
  /** Accessible title; wired as the dialog's `aria-labelledby`. */
  title: string;
}

// Per-instance ids via a module-level sequence. Shared constant ids would be duplicated as soon as two
// overlays coexist in the document (e.g. an `openConfirmDialog` raised from inside an open form
// modal), and `aria-labelledby` would resolve to whichever element comes first in document order, so
// the second dialog would announce the first dialog's title. `packages/ui/src/input.ts` uses the same
// pattern for its `#inputId`, for the same reason: duplicate ids silently break the
// label/description association these ids exist to make.
let overlaySeq = 0;

/** Focuses `target` and reports whether it took focus. */
function focusTook(target: HTMLElement): boolean {
  target.focus();
  return document.activeElement === target;
}

/** Whether `target` is a text field that puts its caret at the end of its value when it takes focus,
 * where setting the `value` property leaves it. Email and number fields do not tell. A selection, or a
 * caret the caller put elsewhere, does not count. */
function restoresCaret(target: HTMLElement): boolean {
  if (target.localName !== 'input' && target.localName !== 'textarea') return false;
  const { selectionStart, type, value } = target as HTMLInputElement | HTMLTextAreaElement;
  if (value === '') return false;
  return selectionStart === null
    ? type === 'email' || type === 'number'
    : selectionStart === value.length;
}

/** Whether `target` controls a list that shows a selected row, as the field of `sb-command` does and a
 * closed select does not. */
function controlsSelectedRow(target: HTMLElement): boolean {
  const list = document.getElementById(target.getAttribute('aria-controls') ?? '');
  return list?.querySelector('[aria-selected="true"]')?.checkVisibility() ?? false;
}

// The last-resort focus restore target (see `OverlayConfiguration.fallbackFocus`): the page's main
// landmark. A `<main>` is not focusable by default.
function focusMainLandmark(): void {
  const main = document.querySelector<HTMLElement>('main, [role="main"]');
  if (main) focusTransiently(main);
}

// A modal `<dialog>` does not stop the page behind it scrolling (PageDown scrolls the page in
// Chrome), so every open overlay holds a counted lock on the root's inline `overflow`: the first
// holder saves the author's value and writes `hidden`, the last release restores it. Counted, not
// per-instance save/restore, so nested modals closing in any order never restore a stale `hidden`.
//
// `overflow: hidden` removes a classic (space-taking) scrollbar, which would widen the page and
// shift its content sideways on every open and close. When the page shows one, the first holder
// also writes `scrollbar-gutter: stable`, which keeps the scrollbar's space reserved while it is
// gone. It reserves the space for the viewport itself, so in-flow, sticky and fixed content all stay
// put, on whichever side the engine draws the scrollbar; a `padding-inline-end` of the scrollbar's
// width would still let `position: fixed` content (a header with `right: 0`) move. Overlay
// scrollbars take no space, so nothing is written for them. `scrollbar-gutter` is Baseline newly
// available: an engine without it keeps the shift
// (scripts/statebloom-guards/baseline-fallback-expiries.tsv).
let scrollLocks = 0;
let savedRootOverflow = '';
/** The author's inline `scrollbar-gutter`, saved when the lock wrote its own; `null` when it did
 * not. */
let savedRootGutter: string | null = null;
function acquireScrollLock(): void {
  if (scrollLocks++ !== 0) return;
  const root = document.documentElement;
  savedRootOverflow = root.style.overflow;
  if (window.innerWidth > root.clientWidth && 'scrollbarGutter' in root.style) {
    savedRootGutter = root.style.getPropertyValue('scrollbar-gutter');
    root.style.setProperty('scrollbar-gutter', 'stable');
  }
  root.style.overflow = 'hidden';
}
function releaseScrollLock(): void {
  if (--scrollLocks !== 0) return;
  const root = document.documentElement;
  root.style.overflow = savedRootOverflow;
  if (savedRootGutter !== null) {
    root.style.setProperty('scrollbar-gutter', savedRootGutter);
    savedRootGutter = null;
  }
}

const SIZE_CLASS: Record<OverlaySize, string> = {
  lg: 'max-w-2xl',
  md: 'max-w-md',
  sm: 'max-w-sm',
  xl: 'max-w-4xl',
};

// The drawer (slide-in) placements. The centered class string in `template()` below is separate;
// these alternates are selected only when `config.placement` is one of the three edge values.
//
// `start-0`/`end-0` are Tailwind's logical inset utilities (`inset-inline-start`/`inset-inline-end`:
// 0), so an `inline-start`/`inline-end` drawer mirrors under `dir="rtl"` for free at rest; only the
// enter animation (driven by `@statebloom/ui`'s `drawer.ts`, outside this file) needs a JS direction
// check, because `transform: translateX()` is a physical operation the cascade cannot mirror.
// `inset-y-0` (top:0/bottom:0) and `inset-x-0` (left:0/right:0, both sides at once) are physical
// Tailwind utilities used here without a logical counterpart: neither expresses a single-sided inline
// inset, and both are identical in either writing direction, a justified exception per §5j rule 2.
//
// The UA stylesheet gives a modal `<dialog>` `margin: auto`, `inset: 0` (both inline sides and both
// block sides) and a `max-width` short of the viewport, which centre it. A drawer therefore resets
// the margin (`m-0`) and the inset opposite its edge (`end-auto`, `start-auto`, `top-auto`), or it
// lands centred or on the opposite edge; the `block-end` sheet also drops the UA `max-width`
// (`max-w-none`) so it spans the viewport.
const DRAWER_SURFACE_BASE =
  'fixed m-0 overflow-hidden data-[overlay-stacked]:overflow-auto border border-[color:var(--border)] bg-[color:var(--surface)] p-6 backdrop:bg-overlay open:flex open:flex-col print:open:hidden';

// Rounded only on the edge that is not flush with the viewport; the flush edge stays square.
// `rounded-e-*`/`rounded-s-*` are logical (they mirror alongside the drawer's own `start-0`/`end-0`);
// `rounded-t-*` is block-axis and therefore direction-independent (§5j rule 4), so it needs no logical
// counterpart.
function drawerSurfaceClass(
  placement: Exclude<OverlayPlacement, 'center'>,
  widthClass: string
): string {
  switch (placement) {
    case 'inline-start':
      return `${DRAWER_SURFACE_BASE} inset-y-0 start-0 end-auto h-full w-full ${widthClass} rounded-e-surface`;
    case 'inline-end':
      return `${DRAWER_SURFACE_BASE} inset-y-0 start-auto end-0 h-full w-full ${widthClass} rounded-s-surface`;
    case 'block-end':
      return `${DRAWER_SURFACE_BASE} inset-x-0 top-auto bottom-0 w-full max-w-none rounded-t-surface`;
  }
}

// The small-viewport height containment (see the module header) is a mandatory outer ceiling
// (design_system_authoring.md §5f). The centred surface and the `block-end` sheet stop 2rem and the
// safe-area insets short of the viewport height; an `inline-start`/`inline-end` drawer is full
// height, so its ceiling is the viewport height itself (`100dvh`), which also overrides the UA's
// `max-height` for a modal dialog. It is an inline style, which always
// wins over a Tailwind `max-h-*` class on the same element (inline specificity beats any class
// selector; the two do not intersect, only one wins), so a drawer's own size-driven height preference
// cannot be a separate class; it is composed into the same `max-height` value via CSS `min()`. The
// `sm`/`md`/`lg`/`xl` ceiling below reuses the rem magnitudes `SIZE_CLASS` uses for width
// (24rem/28rem/42rem/56rem): the same size steps applied to whichever axis the placement needs,
// rather than a second, independently-tuned scale.
const BLOCK_END_HEIGHT_REM: Record<OverlaySize, string> = {
  lg: '42rem',
  md: '28rem',
  sm: '24rem',
  xl: '56rem',
};

// The cap last written to each dialog. Compared instead of read back from the style: an engine
// re-serializes a `calc()`/`min()` value, so the read-back is not the string that was written.
const appliedHeightCaps = new WeakMap<HTMLDialogElement, string>();

/** Writes the height cap onto `dialog` through the CSSOM, in `dvh`.
 * Writes nothing when the cap is already in place. */
function applyOverlayHeightCap(
  dialog: HTMLDialogElement,
  size: OverlaySize | undefined,
  placement: OverlayPlacement
): void {
  const viewportCap = `calc(100dvh - 2rem - env(safe-area-inset-top, 0px) - env(safe-area-inset-bottom, 0px))`;
  let cap: string;
  switch (placement) {
    case 'center':
      cap = viewportCap;
      break;
    case 'block-end':
      cap = `min(${BLOCK_END_HEIGHT_REM[size ?? 'md']}, ${viewportCap})`;
      break;
    case 'inline-start':
    case 'inline-end':
      cap = '100dvh';
      break;
  }
  if (appliedHeightCaps.get(dialog) === cap) return;
  dialog.style.setProperty('max-height', cap);
  appliedHeightCaps.set(dialog, cap);
}

/** The least height, in px, the content region keeps under a header that does not scroll. */
const MIN_REGION_HEIGHT = 96;

/** Sets `data-overlay-stacked` on `dialog` and its content region when the header leaves the region
 * less than {@link MIN_REGION_HEIGHT}, and removes it otherwise. The height compared is the cap's,
 * which does not depend on the current layout, so the two layouts cannot alternate. */
function fitOverlayHeader(dialog: HTMLDialogElement, header: Element, region: Element): void {
  const style = getComputedStyle(dialog);
  const room =
    Number.parseFloat(style.maxHeight) -
    Number.parseFloat(style.paddingTop) -
    Number.parseFloat(style.paddingBottom) -
    header.getBoundingClientRect().height -
    Number.parseFloat(getComputedStyle(header).marginBottom);
  const stacked = room < MIN_REGION_HEIGHT;
  if (dialog.hasAttribute('data-overlay-stacked') === stacked) return;
  dialog.toggleAttribute('data-overlay-stacked', stacked);
  region.toggleAttribute('data-overlay-stacked', stacked);
  // The focused control may have been in view only in the previous layout.
  const focused = document.activeElement;
  if (focused !== dialog && dialog.contains(focused)) focused?.scrollIntoView({ block: 'nearest' });
}

/**
 * Headless modal overlay: plain `HTMLElement` + lit-html over a native `<dialog>` opened with
 * `showModal()`. Owns focus trap (native to `showModal`) + focus restore, Escape/backdrop close (gated
 * by `dismissable`), `role="dialog"` + `aria-labelledby`. No framework island is rendered inside.
 */
export class OverlayElement extends HTMLElementBase {
  private config: OverlayConfiguration | null = null;
  /** The element focused when the dialog opened, held until focus is restored; `null` when no
   * restore is pending. */
  private previousFocus: HTMLElement | null = null;
  /** Set only on the `beforeClose` opt-in path; see {@link handleClose}. Never read or written when
   * no hook is configured, so the no-opt-in close path does not touch it. */
  private closing = false;
  /** Per-instance ARIA wiring ids; see the `overlaySeq` note above for why these are not constants. */
  private readonly titleId = `sb-overlay-title-${(overlaySeq += 1)}`;
  private readonly descriptionId = `sb-overlay-description-${overlaySeq}`;
  /** Whether this instance currently holds one count of the page scroll lock. */
  private holdsScrollLock = false;
  /**
   * Counts this element's own `dialog.close()` calls whose `close` event has not arrived yet; each
   * event consumes one, so {@link handleNativeClose} ignores it. The browser fires that event in a
   * later task, so a close, re-open and close before either event arrives leaves two pending. Not
   * reset on open: the earlier events are still queued.
   */
  private pendingOwnCloseEvents = 0;
  /** The dialog this element opened with `showModal()` and recorded with {@link addOpenModal}, until
   * it closes. */
  private openModal: HTMLDialogElement | null = null;
  /** Re-runs {@link fitOverlayHeader} when the dialog or its header changes size. */
  private headerObserver: ResizeObserver | null = null;

  /** A configuration was set while the element was out of the document, where a dialog cannot open. */
  private openOnConnect = false;

  private readonly instanceMessages = new InstanceMessages(overlayText, () => this.requestRender());

  /** Overrides the built-in text for this element. */
  public get messages(): Partial<OverlayMessages> | undefined {
    return this.instanceMessages.override;
  }

  public set messages(messages: Partial<OverlayMessages> | undefined) {
    this.instanceMessages.override = messages;
  }

  public set configuration(value: OverlayConfiguration) {
    this.config = value;
    if (!this.isConnected) {
      this.openOnConnect = true;
      return;
    }
    this.requestRender();
    this.openDialog();
  }

  public connectedCallback(): void {
    this.instanceMessages.connect();
    upgradeProperties(this, ['messages', 'configuration']);
    this.requestRender();
    if (this.openOnConnect) {
      this.openOnConnect = false;
      this.openDialog();
    }
  }

  public disconnectedCallback(): void {
    this.instanceMessages.disconnect();
    // Removed while open: release what the open dialog held and return focus, as a close does.
    // A close releases the scroll lock before `onClose`, so a caller's `destroy()` there restores
    // nothing here and the close restores focus after `onClose` returns.
    const wasOpen = this.holdsScrollLock;
    this.releaseOpenModal();
    this.releasePageScroll();
    if (wasOpen) this.restoreFocus();
  }

  /**
   * Programmatic teardown for `openOverlay`: close the dialog and restore focus to the invoker
   * (or the fallback, see {@link OverlayConfiguration.fallbackFocus}), without firing `onClose` (the
   * caller is already tearing down). Safe to call repeatedly.
   */
  public dispose(): void {
    this.closeOwnDialog();
    this.releaseOpenModal();
    this.releasePageScroll();
    this.restoreFocus();
  }

  /** Returns focus once per open: to the element focused before the dialog opened when it is still
   * in the document and takes focus, else to {@link OverlayConfiguration.fallbackFocus}, else to the
   * main landmark. */
  private restoreFocus(): void {
    const previous = this.previousFocus;
    if (previous === null) return;
    this.previousFocus = null;
    if (previous.isConnected && focusTook(previous)) return;
    const fallback = this.config?.fallbackFocus?.();
    if (fallback && focusTook(fallback)) return;
    focusMainLandmark();
  }

  /** Close the inner dialog on the element's own behalf, marking the `close` event it fires as
   * expected. The attribute fallback fires no event, so it sets no mark. */
  private closeOwnDialog(): void {
    const dialog = this.querySelector('dialog');
    if (!dialog?.open) return;
    if (typeof dialog.close === 'function') {
      this.pendingOwnCloseEvents++;
      dialog.close();
    } else {
      dialog.removeAttribute('open');
    }
  }

  private releasePageScroll(): void {
    if (!this.holdsScrollLock) return;
    this.holdsScrollLock = false;
    releaseScrollLock();
    this.headerObserver?.disconnect();
    this.headerObserver = null;
  }

  /** Drops this element's dialog from the open modal dialogs, which sends the toast stack and live
   * regions it hosted to the next modal down or back home, synchronously. Idempotent. */
  private releaseOpenModal(): void {
    const dialog = this.openModal;
    if (dialog === null) return;
    this.openModal = null;
    removeOpenModal(dialog);
  }

  private get dismissable(): boolean {
    return this.config?.dismissable ?? true;
  }

  // The height cap is written right after the commit, in the same task, so the dialog is never
  // painted without it.
  private readonly requestRender = (): void => {
    const config = this.config;
    if (!config) {
      return;
    }
    render(this.template(config), this);
    const dialog = this.querySelector('dialog');
    if (dialog) {
      applyOverlayHeightCap(dialog, config.size, config.placement ?? 'center');
    }
  };

  private openDialog(): void {
    const dialog = this.querySelector('dialog');
    if (!dialog || dialog.open) {
      return;
    }
    this.previousFocus = (document.activeElement as HTMLElement | null) ?? document.body;
    const modal = typeof dialog.showModal === 'function';
    if (modal) {
      dialog.showModal();
    } else {
      dialog.setAttribute('open', '');
    }
    if (!this.holdsScrollLock) {
      this.holdsScrollLock = true;
      acquireScrollLock();
    }
    const contentRegion = this.querySelector<HTMLElement>('[data-overlay-content]');
    const header = dialog.querySelector(':scope > header');
    if (header && contentRegion) this.watchHeader(dialog, header, contentRegion);
    // Initial focus: the first of these that takes it, so focus always lands inside the dialog. An
    // `[autofocus]` element was already focused by `showModal()`; it is focused again rather than
    // overridden, which also covers the non-modal fallback.
    const targets = [
      this.config?.initialFocus,
      dialog.querySelector<HTMLElement>('[autofocus]'),
      contentRegion && firstTabbable(contentRegion),
      this.querySelector<HTMLElement>('[data-overlay-close]'),
    ];
    for (const target of targets) {
      if (!target) continue;
      if (modal && (restoresCaret(target) || controlsSelectedRow(target)) && isTabbable(target)) {
        this.focusOnceLaidOut(dialog, target);
        break;
      }
      if (focusTook(target)) break;
    }
    // Recorded after focus is placed: the toast stack and live regions that move in never hold it.
    if (modal) {
      this.openModal = dialog;
      addOpenModal(dialog);
    }
  }

  /**
   * Initial focus two frames after the dialog opened, on a field for which a screen reader leaves the
   * dialog out otherwise. The dialog opens at once, with nothing focused. Focus that went somewhere in
   * the meantime stays there.
   *
   * A field that controls a list with a selected row (#468): Chrome reports the row as newly selected
   * when the dialog shows it, and NVDA then drops what it is saying if the focused field controls that
   * list. By the later focus change that report is over.
   *
   * A field that restores its caret (#461): VoiceOver with Safari reads the dialog only when both hold:
   *   - The browser's own dialog focusing steps place the focus. After `focus()` WebKit reports the
   *     restored caret as a move of the user, and VoiceOver says the word there over the dialog.
   *   - The dialog is in the accessibility tree by then. A single focus change that comes along with
   *     the dialog itself is often lost, and VoiceOver stays on the control that opened it.
   * So the dialog is opened again in place for the focus.
   */
  private focusOnceLaidOut(dialog: HTMLDialogElement, target: HTMLElement): void {
    (document.activeElement as HTMLElement | null)?.blur();
    requestAnimationFrame(() => {
      requestAnimationFrame(() => {
        if (topmostOpenModal() !== dialog || document.activeElement !== document.body) return;
        if (restoresCaret(target)) {
          const { autofocus } = target;
          target.autofocus = true;
          this.closeOwnDialog();
          dialog.showModal();
          target.autofocus = autofocus;
        }
        focusTook(target);
      });
    });
  }

  // Fitted once at open, before focus is placed, so the focused control is scrolled into view in the
  // layout it will be seen in.
  private watchHeader(dialog: HTMLDialogElement, header: Element, region: Element): void {
    fitOverlayHeader(dialog, header, region);
    if (typeof ResizeObserver === 'undefined') return;
    this.headerObserver?.disconnect();
    this.headerObserver = new ResizeObserver(() => {
      if (dialog.open) fitOverlayHeader(dialog, header, region);
    });
    this.headerObserver.observe(dialog);
    this.headerObserver.observe(header);
  }

  // The dismissal entry point (Escape via `handleCancel`, backdrop via `handleBackdropClick`, the
  // header close button's `@click`). The branch is explicit rather than an unconditional
  // `await config.beforeClose?.()`: making this method `async` would put a microtask tick between the
  // dismissal and `dialog.close()` for every overlay, including those that never asked for a hook.
  // With the branch, a caller that sets no hook runs `finishClose` on the same synchronous tick
  // (pinned by the "SAME synchronous tick" test in `overlay-element.a11y.test.ts`), and only an
  // opt-in caller defers.
  private readonly handleClose = (): void => {
    const config = this.config;
    if (!config) {
      return;
    }
    const beforeClose = config.beforeClose;
    if (beforeClose === undefined) {
      this.finishClose(config);
      return;
    }
    // The dialog stays `[open]` (and therefore interactive) for the hook's duration, so guard against
    // a second dismissal arriving mid-exit, a window the synchronous path does not have.
    if (this.closing) {
      return;
    }
    this.closing = true;
    void this.runBeforeClose(beforeClose).then(() => {
      this.finishClose(config);
    });
  };

  /** Await the caller's hook, swallowing any failure: a broken exit animation must not leave an
   * overlay stranded open. Separate from {@link handleClose} so that method stays synchronous. */
  private async runBeforeClose(beforeClose: () => Promise<void> | void): Promise<void> {
    try {
      await beforeClose();
    } catch {
      // Ignored: fall through to the close below.
    }
  }

  // Do not replace `dialog.close()` in `finishClose` with `dialog.requestClose()`.
  // `dialog.close()` closes unconditionally and fires only `close`. `dialog.requestClose()` instead
  // fires the same cancelable `cancel` event Escape triggers, synchronously, before closing; a
  // listener calling `event.preventDefault()` during that dispatch vetoes the close (observed in
  // Chromium via Playwright).
  //
  // `finishClose` is reached only after the close decision is final: `handleClose` has either had no
  // hook to await or has awaited `beforeClose` to completion. `requestClose()` here would fire another
  // `cancel` event through `handleCancel` (wired to this dialog's `@cancel`), which unconditionally
  // `preventDefault()`s and then, if `dismissable`, calls `handleClose()` again: a re-entrant close
  // cycle for every dismissal.
  //
  // Using `requestClose()` as the sole close entry point instead does not work either: its veto is a
  // synchronous-cancelable event (`preventDefault()` only has effect while the listener is still
  // running), whereas `beforeClose` is an async, awaited seam that holds the dialog open, painted, and
  // focus-trapped for an animation's whole duration. A synchronous veto cannot express "hold open
  // until this promise settles".
  //
  // The one thing `requestClose()` adds over `close()`, a "was this close request
  // user/browser-initiated" signal via the vetoable `cancel` event, is not needed: every close path
  // (Escape via the dialog's native `cancel`, backdrop click, the header close button, a caller's
  // `dispose()`, and a native close observed through `handleNativeClose`) is an explicit, named JS
  // entry point in this file.
  /** The close itself: close the dialog, release the toast stack and live regions it hosted, announce
   * it, hand control back to the caller, restore focus, in that order. Also clears `closing`
   * (a no-op on the no-hook path, which never sets it) so a caller that reopens this same instance
   * later (`configuration`'s setter re-triggers `openDialog()` when the dialog is not open) can close
   * it again through the hook path; without this reset, `handleClose`'s mid-exit guard above would
   * see a stale `true` from the previous close and ignore every subsequent dismissal. */
  private finishClose(config: OverlayConfiguration): void {
    this.closing = false;
    this.closeOwnDialog();
    this.releaseOpenModal();
    this.releasePageScroll();
    this.dispatchEvent(new CustomEvent('overlay-close', { bubbles: true, composed: true }));
    config.onClose();
    this.restoreFocus();
  }

  // Native `cancel` fires on Escape. Always preventDefault so the dialog's own close path is used;
  // only propagate to `handleClose` when the overlay is dismissable. A non-cancelable `cancel` is the
  // browser announcing that it will close the dialog regardless (it allows one veto per user
  // activation), so it is a real close request even for a `dismissable: false` overlay.
  private readonly handleCancel = (event: Event): void => {
    event.preventDefault();
    if (this.dismissable || !event.cancelable) {
      this.handleClose();
    }
  };

  // The dialog's native `close` event. The element's own `dialog.close()` calls mark their event as
  // expected; any other close (`<form method="dialog">`, outside script, a browser-forced close the
  // cancel path did not already handle) completes here without `beforeClose`, since the surface is
  // already hidden. Ignored when the dialog is open again and once the element is disconnected
  // (removal while open never fires `onClose`). While a `beforeClose` hook is pending, its
  // `finishClose` completes the close once; only the hosted toast stack and live regions leave the
  // hidden dialog now.
  private readonly handleNativeClose = (): void => {
    if (this.pendingOwnCloseEvents > 0) {
      this.pendingOwnCloseEvents--;
      return;
    }
    const config = this.config;
    if (!config || !this.isConnected || this.querySelector('dialog')?.open) {
      return;
    }
    this.releaseOpenModal();
    if (this.closing) {
      return;
    }
    this.finishClose(config);
  };

  // `event.target === dialog` is true both for a genuine `::backdrop` click and for a click landing on
  // the dialog's own surface that isn't inside a child, e.g. the `p-6` padding, or the gaps between
  // the header/content children. Without a coordinate check, missing a button by a few px, or
  // clicking to deselect text inside the dialog, would close it and discard whatever state the (often
  // form-carrying, via `FormModalHost`) content held. Hit-testing the pointer against the dialog's
  // `getBoundingClientRect()` is the standard `<dialog>` idiom for telling a real
  // outside-the-surface backdrop click apart from a click on the dialog's own padding/whitespace.
  // Strict inequalities so a click exactly on the boundary counts as inside (no dismissal), the
  // conservative choice, since accidental dismissal is what this guards against.
  // A press-inside-then-drag-outside gesture (a text-selection drag: pointerdown on the surface,
  // release on the backdrop) retargets its click to the dialog with outside coordinates, so the
  // coordinate test alone would read it as a backdrop click. `handleBackdropPointerDown` records
  // whether the press began inside the surface (a child, or the dialog's own padding); the click
  // consumes the flag and does not dismiss when it was set. A click with no preceding pointerdown
  // (programmatic/keyboard activation) keeps the coordinate-only behaviour.
  // A consumer's own panel element that is a plain HTMLElement, not an `OverlayElement`,
  // needs its own copy of this logic; there is no shared export (the public surface is frozen).
  private pressStartedInside = false;

  private isOutsideSurface(dialog: HTMLElement, event: MouseEvent): boolean {
    if (event.target !== dialog) {
      return false;
    }
    const rect = dialog.getBoundingClientRect();
    return (
      event.clientX < rect.left ||
      event.clientX > rect.right ||
      event.clientY < rect.top ||
      event.clientY > rect.bottom
    );
  }

  private readonly handleBackdropPointerDown = (event: MouseEvent): void => {
    const dialog = this.querySelector('dialog');
    this.pressStartedInside = dialog !== null && !this.isOutsideSurface(dialog, event);
  };

  private readonly handleBackdropClick = (event: MouseEvent): void => {
    const pressStartedInside = this.pressStartedInside;
    this.pressStartedInside = false;
    if (!this.dismissable || pressStartedInside) {
      return;
    }
    const dialog = this.querySelector('dialog');
    if (dialog && this.isOutsideSurface(dialog, event)) {
      this.handleClose();
    }
  };

  // Native `showModal()` does not trap Tab-cycling on its own: enough Tab presses walk focus straight
  // out of the dialog and onto `document.body`. So the dialog moves focus itself on every Tab and
  // Shift+Tab (`preventDefault()`, then the next or previous stop in its own list, wrapping at the
  // ends) instead of intercepting only Tab past the last stop. Intercepting only the ends relied on
  // the browser's Tab landing on them, and it does not always: with macOS keyboard navigation off
  // (the default), Safari's Tab reaches only text fields, so in a dialog of buttons it never lands on
  // an end and one Tab leaves the dialog (#232). The list is the real Tab stops (`tabbable.ts`) in
  // the browser's sequential order (`tabOrder`): positive `tabindex` first, one stop per radio group.
  // Consequences: in Safari with keyboard navigation off, Tab inside a dialog reaches its buttons
  // too, as Option+Tab does (and Option+Tab is handled the same way); Ctrl+Tab and Cmd+Tab are left
  // to the browser. A press an inner trap already claimed (`defaultPrevented`, such as a date
  // picker's calendar inside the dialog) is left alone. Controls inside a shadow root are not in
  // the list; nothing in StateBloom renders into one.
  private readonly handleKeydown = (event: KeyboardEvent): void => {
    if (event.key !== 'Tab' || event.ctrlKey || event.metaKey || event.defaultPrevented) {
      return;
    }
    const dialog = this.querySelector('dialog');
    if (!dialog) {
      return;
    }
    event.preventDefault();
    nextTabStop(tabOrder(dialog, event.shiftKey), document.activeElement, event.shiftKey)?.focus();
  };

  private template(config: OverlayConfiguration) {
    const size = SIZE_CLASS[config.size ?? 'md'];
    const placement = config.placement ?? 'center';
    // The true branch is the centered surface every caller gets when `placement` is unset; the false
    // branch is reached only for the three edge values. Its width leaves a 1rem gutter on each side:
    // the size's `max-w-*` replaces the browser's own `max-width` gutter for a `<dialog>`.
    const surfaceClass =
      placement === 'center'
        ? `m-auto w-[calc(100%-2rem)] ${size} overflow-hidden data-[overlay-stacked]:overflow-auto rounded-surface border border-[color:var(--border)] bg-[color:var(--surface)] p-6 backdrop:bg-overlay open:flex open:flex-col print:open:hidden`
        : drawerSurfaceClass(placement, size);
    return html`
      <dialog
        aria-describedby=${config.description ? this.descriptionId : nothing}
        aria-labelledby=${this.titleId}
        class=${surfaceClass}
        data-testid=${config.testId ?? 'overlay'}
        role=${ifDefined(config.role)}
        @cancel=${this.handleCancel}
        @close=${this.handleNativeClose}
        @click=${this.handleBackdropClick}
        @pointerdown=${this.handleBackdropPointerDown}
        @keydown=${this.handleKeydown}
      >
        <header class="mb-4 flex shrink-0 items-start justify-between gap-4">
          <div class="min-w-0 space-y-1 wrap-anywhere">
            <h2 class="text-xl font-semibold text-[color:var(--app-fg)]" id=${this.titleId}>
              ${config.title}
            </h2>
            ${
              config.description
                ? html`<p
                    class="text-sm text-[color:var(--text-muted)]"
                    data-overlay-description
                    id=${this.descriptionId}
                  >
                    ${config.description}
                  </p>`
                : nothing
            }
          </div>
          <button
            aria-label=${this.instanceMessages.text.close}
            class="flex h-8 w-8 shrink-0 items-center justify-center rounded-full border border-transparent bg-transparent font-[family-name:inherit] text-[color:var(--text-muted)] hover:bg-[color:var(--surface-muted)] hover:text-[color:var(--app-fg)]"
            data-overlay-close
            type="button"
            @click=${this.handleClose}
          >
            ✕
          </button>
        </header>
        <div
          class="min-h-0 flex-1 overflow-y-auto overscroll-contain data-[overlay-stacked]:flex-none data-[overlay-stacked]:overflow-visible"
          data-overlay-content
          role="group"
          tabindex="0"
        >
          ${config.content}
        </div>
      </dialog>
    `;
  }
}

/** StateBloom's default tag for the modal overlay (the `sb-*` prefix, ADR-0006 §2). A host registers
 * under another tag by passing it to {@link defineOverlay}. */
export const OVERLAY_DEFAULT_TAG = 'sb-overlay';

/**
 * Register {@link OverlayElement} under `tag` (default {@link OVERLAY_DEFAULT_TAG}). Caller-invoked,
 * so importing the module has no `customElements.define` side-effect and stays tree-shake-safe (like
 * `defineTooltip()`). Guarded + idempotent via `defineElement`.
 */
export function defineOverlay(tag: `${string}-${string}` = resolveTag('overlay')): void {
  defineElement(tag, OverlayElement);
}

// The default-prefix tag (see `accordion.ts`).
declare global {
  interface HTMLElementTagNameMap {
    'sb-overlay': OverlayElement;
  }
}
