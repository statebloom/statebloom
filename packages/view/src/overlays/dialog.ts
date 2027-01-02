// The headless modal-overlay shell, `<sb-dialog>`: a native `<dialog>` opened with `showModal()`. Focus
// trap (`showModal` plus a trap that moves focus on every Tab), initial focus and focus restore with a
// fallback, Escape/backdrop close (unless `persistent`), `role="dialog"` +
// `aria-labelledby`/`aria-describedby`. Rationale for each rule below is in packages/view/DESIGN.md.
//
// `open` (ADR-0041 §6):
//   - The dialog opens at the first render in which `open` is set, `heading` and `body` are there and the
//     element is connected. Taken out of the document it closes, and put back it opens again.
//   - Clearing `open` from code closes the dialog in the same call and restores focus, with no
//     `beforeClose` and no event; so does removing the element.
//   - When the user closes it, `beforeClose` runs first and `open` stays true until that settles. Then the
//     dialog closes, `open` is cleared, `dialog-close` fires and focus is restored, in that order.
//
// The close button's label comes from the message catalog (`messages.ts`); registration is the
// caller-invoked {@link defineDialog} helper.
//
// Small-viewport containment:
//   - The height cap is unconditional (no width breakpoint) and set as an inline `max-height`
//     through the CSSOM (never a `style` attribute, which a strict `style-src` CSP blocks): one
//     `dvh` value minus `env(safe-area-inset-*, 0px)`, or `100dvh` for a full-height
//     `inline-start`/`inline-end` drawer. There is no `vh` fallback; see DESIGN.md.
//     Tailwind classes cannot express the composed `calc()`/`min()` value.
//   - `overflow-y-auto` is on `[data-dialog-content]`, not the `<dialog>`: the dialog is a flex
//     column of a `shrink-0` header and a `flex-1 min-h-0 overflow-y-auto` content region. `min-h-0`
//     is required, or the region overflows the cap instead of scrolling.
//   - When the header leaves the region less than `MIN_REGION_HEIGHT`, `data-dialog-stacked` makes
//     the dialog the one scroller and the header scrolls with the body.
//   - `footer` is outside the content region, so it stays in view under the scrolling content. With
//     `data-dialog-stacked` it follows the content in the one scroller.
//   - The content region is wider than its content by the room of a focus ring, taken back with a
//     negative margin, or its `overflow` would cut the ring of a control at its edge (#535).
//   - While the content region scrolls, or the stacked dialog around it does, the region is a Tab
//     stop (`scroll-stop.ts`), so it is keyboard-scrollable. It is one of the stops the focus trap
//     moves through (it re-reads them, `tabbable.ts`, on every Tab keydown) and the initial focus
//     only where nothing else takes it. It is an unnamed group: when focus lands inside a named one,
//     VoiceOver says that name and leaves out the dialog's role and message (#453).
//   - The close button is `h-8 w-8` (32×32 px), and never under `--sb-target-min` (44px with a coarse
//     pointer).
//   - `flex`/`flex-col` are gated behind `open:` (`[open]`): a bare `.flex` class outranks the UA's
//     `dialog { display: none; }` and keeps a closed dialog laid out and hit-testable.
//
// Motion (`overlay-motion.ts`, ADR-0049). A centred dialog grows a little from its centre as it fades in,
// and leaves the same way:
//   - It closes first, on the same tick as the dismissal: the page takes input, focus is restored and
//     `dialog-close` has fired. Only then does the closed `<dialog>` show once more, as an `inert`
//     `popover="manual"` that fades out (`#playExit`). A popover, since `[open]` would mean open.
//   - Taken out of the document it goes at once. So does one the browser closed (`<form
//     method="dialog">`), which may have been off the screen for a frame already.
//   - With `beforeClose` the caller has an animation of its own, and the element plays none. The hook is
//     an optional, opaque async function `handleClose()` awaits before closing; `openDrawer()` in
//     `@statebloom/ui` slides its drawer out in it. `handleClose`/`finishClose` keep an explicit
//     no-hook branch so an overlay without one closes synchronously.
//
// Swiping (`swipeable`, `dialog-swipe.ts`). A drawer that a finger can swipe away is inside a scroller, so its
// `<dialog>` fills the viewport and shows nothing of its own, and the surface is an element in it
// (`surfaceOf`). Every other dialog is its own surface. Which of the two a dialog has is settled when it
// opens.
//
// Open modal dialogs. A dialog opened with `showModal()` is recorded in `open-modals.ts` from the
// moment focus is inside it until it closes by any route (`finishClose`, a native close, `open` cleared,
// removal while open). The toast stack and the announcer's live regions follow the topmost entry,
// since everything outside it is inert. The non-modal fallback (no `showModal`) records nothing.
import { html, nothing, type TemplateResult } from 'lit-html';
import { ifDefined } from 'lit-html/directives/if-defined.js';
import { cx } from '../cx.js';
import { declaredElement } from '../declared-element.js';
import { defineElement, tag as resolveTag } from '../define-element.js';
import { eventType } from '../define-view.js';
import { declareElement, type ElementContent } from '../element-declaration.js';
import { watchScrollStop } from '../scroll-stop.js';
import { startsPress } from '../press-start.js';
import type { Dispose } from '../signals.js';
import { focusTransiently } from '../transient-focus.js';
import {
  addOpenModal,
  notifyOpenModals,
  removeOpenModal,
  topmostOpenModal,
} from '../open-modals.js';
import { createSwipe, type Swipe } from './dialog-swipe.js';
import { canAnimate, fadeBackdrop, playEnter, playExit } from './overlay-motion.js';
import { togglePlatformPopover } from './popover-visibility.js';
import { firstTabbable, isTabbable, nextTabStop, tabOrder } from './tabbable.js';
import { messageSource, type MessageSource, type DialogMessages } from '../messages.js';

const dialogText: MessageSource<DialogMessages> = /* @__PURE__ */ messageSource({
  dialog: { close: 'Close dialog' },
});

/** Width presets for the modal surface: the naming spine's `sm`/`md`/`lg` scale with the same
 * meaning as every other `size`, plus one larger step, `xl`, for a dialog or drawer that holds a
 * whole form or table. `guides/design-system-authoring.md` §1 allows extending the scale outward
 * this way (`icon()`'s `xs` is the other case); a step is never renamed. */
export type DialogSize = 'sm' | 'md' | 'lg' | 'xl';

/**
 * Placement of the modal surface. Absent/`'center'` renders the centered surface; consumers that never
 * set it get the centered class string and inline height cap unchanged.
 *
 * The three edge values compose a slide-in drawer: `'inline-start'`/`'inline-end'` are writing-
 * direction-relative (not physical left/right). They are placed with Tailwind's logical `start-0`/
 * `end-0` inset utilities, so they mirror under `dir="rtl"` for free (design-system-authoring.md §5j
 * rule 1). `'block-end'` anchors to the physical bottom edge; the block axis never mirrors under `dir`
 * (§5j rule 4), so a physical anchor needs no logical counterpart. `@statebloom/ui`'s `openDrawer()` is the
 * only intended caller of the three edge values; see packages/ui/DESIGN.md, "drawer.ts", for why one primitive
 * with an anchor axis covers this rather than a separate Drawer/Sheet split, and for the direction-
 * aware enter animation the resting position above does not by itself provide (`transform:
 * translateX()` is a physical operation the cascade cannot mirror, unlike a logical inset).
 */
export type DialogPlacement = 'block-end' | 'center' | 'inline-end' | 'inline-start';

/** What `<sb-dialog>` takes. */
export const dialogDeclaration = /* @__PURE__ */ declareElement({
  names: 'dialog',
  props: {
    /** Whether the dialog is shown. Set it to open the dialog. It is cleared once the user has closed it;
     * clearing it from code closes the dialog at once, without `dialog-close`. */
    open: { default: false, reflect: true },
    /** The visible title, and the dialog's accessible name. */
    heading: { type: 'string' },
    /** A subtitle under the heading, and the dialog's accessible description. */
    description: { type: 'string' },
    /**
     * Where the surface is. The three edges make a drawer; `openDrawer()` in `@statebloom/ui` slides it in.
     * `inline-start` and `inline-end` follow the writing direction, and `block-end` is the bottom edge.
     */
    placement: {
      type: ['center', 'inline-start', 'inline-end', 'block-end'],
      default: 'center',
    },
    /** Width of the surface, or the greatest height of one at `block-end`. */
    size: { type: ['sm', 'md', 'lg', 'xl'], default: 'md' },
    /** A message that interrupts the user and needs an answer: `role="alertdialog"`. Give it a
     * `description` too, which that role expects. */
    alert: false,
    /**
     * Keeps the dialog open on a click on the backdrop, and on Escape while the browser allows that. A
     * browser lets a page refuse Escape once per user activation; after repeated presses it closes the
     * dialog itself, which counts as a close by the user.
     */
    persistent: false,
    /**
     * Lets a finger swipe a drawer out through its edge, which closes it as the user's other ways do. Under
     * `prefers-reduced-motion: reduce` the drawer does not follow the finger and closes after the swipe. Not
     * for a centred or a `persistent` dialog. Set it before the dialog opens.
     */
    swipeable: false,
  },
  properties: {
    /** What the dialog shows under the heading: text, a template or a DOM node you keep updating. */
    body: undefined as ElementContent | Node | undefined,
    /** What stays in view under the body, such as the actions. It scrolls with the body in a panel too
     * low for both. */
    footer: undefined as ElementContent | Node | undefined,
    /**
     * The element in `body` that takes focus when the dialog opens, for example the safe action of an
     * alert. Without it focus goes to an element with `autofocus`, else to the first Tab stop in `body`
     * if it is in view without scrolling, else, where `body` has no Tab stop and is in view as a whole,
     * to the first one in `footer`, else to the close button; so does focus that this element cannot
     * take. The dialog then opens at its top. Where the close button is hidden, the content takes the
     * focus.
     *
     * A text field with a value gets the focus two frames after the dialog opened, so that VoiceOver reads
     * the dialog first. In Safari its caret is then at the start of the value. To choose the caret or a
     * selection, set it before the dialog opens.
     */
    initialFocus: undefined as HTMLElement | undefined,
    /**
     * Where focus goes when the dialog has closed and the element that had it before is gone or cannot
     * take it, such as the row a dialog deleted. Called at that moment, so it can return an element that
     * exists only after the change. Without it, or without a result that takes focus, focus goes to the
     * page's `<main>` landmark, without scrolling.
     */
    fallbackFocus: undefined as (() => HTMLElement | null | undefined) | undefined,
    /**
     * Runs before the dialog closes for the user, for an exit animation of your own. The dialog stays
     * open, and `open` true, until the promise settles; a rejection closes it too. With it the dialog
     * plays none of its own animations. Without it the whole close is synchronous, and a centred dialog
     * fades out after it. It is called once per close, and not for a dialog that is already hidden: a
     * `<form method="dialog">`, script that called `dialog.close()`, or a drawer that a finger has swiped off
     * the screen.
     */
    beforeClose: undefined as (() => Promise<void> | void) | undefined,
  },
  events: {
    /** The user closed the dialog, in any way there is. `open` is already false. */
    'dialog-close': eventType(),
  },
  messages: dialogText,
  required: ['heading', 'body'],
  // On the surface: the `<dialog>`, or the element in it that is swiped.
  rootClass: true,
});

// Per-instance ids via a module-level sequence. Shared constant ids would be duplicated as soon as two
// overlays coexist in the document (e.g. a confirmation raised from inside an open form
// modal), and `aria-labelledby` would resolve to whichever element comes first in document order, so
// the second dialog would announce the first dialog's title. `packages/ui/src/input.ts` uses the same
// pattern for its `#inputId`, for the same reason: duplicate ids silently break the
// label/description association these ids exist to make.
let dialogSeq = 0;

/** Where a centred dialog comes from and goes to: its own centre. */
const ORIGIN = 'scale(0.96)';

/** How many closed dialogs are still fading out, each with its backdrop. */
let leaving = 0;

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
  const id = target.getAttribute('aria-controls');
  // Firefox warns about a lookup of the empty string.
  const list = id ? document.getElementById(id) : null;
  return list?.querySelector('[aria-selected="true"]')?.checkVisibility() ?? false;
}

/** Whether all of `target` shows in every box between it and `dialog` that cuts off what overflows it,
 * as they are scrolled now, so that focusing it scrolls nothing. */
function isInView(target: Element, dialog: Element): boolean {
  const box = target.getBoundingClientRect();
  for (let parent = target.parentElement; parent !== null; parent = parent.parentElement) {
    const overflows =
      parent.scrollHeight > parent.clientHeight || parent.scrollWidth > parent.clientWidth;
    if (overflows && getComputedStyle(parent).overflow !== 'visible') {
      const outer = parent.getBoundingClientRect();
      const top = outer.top + parent.clientTop;
      const left = outer.left + parent.clientLeft;
      // A pixel of rounding between the two boxes scrolls nothing.
      if (
        box.top < top - 1 ||
        box.bottom > top + parent.clientHeight + 1 ||
        box.left < left - 1 ||
        box.right > left + parent.clientWidth + 1
      ) {
        return false;
      }
    }
    if (parent === dialog) break;
  }
  return true;
}

// The last-resort focus restore target (see `fallbackFocus`): the page's main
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

const SIZE_CLASS: Record<DialogSize, string> = {
  lg: 'sb:max-w-2xl',
  md: 'sb:max-w-md',
  sm: 'sb:max-w-sm',
  xl: 'sb:max-w-4xl',
};

// The drawer (slide-in) placements. The centered class string in `template()` below is separate;
// these alternates are selected only when `placement` is one of the three edge values.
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
// The padding, border and scroll behavior of every placement. `scroll-p-*` keeps the ring of a control
// that focus scrolls to inside the scroller, on the content region and on a stacked dialog.
const SURFACE_LOOK =
  'sb:overflow-hidden sb:data-[dialog-stacked]:overflow-auto sb:data-[dialog-stacked]:scroll-p-[calc(var(--sb-focus-ring-width,2px)+2px)] sb:border sb:border-[color:var(--sb-border)] sb:bg-[color:var(--sb-surface)] sb:p-[var(--sb-dialog-padding,calc(var(--spacing,0.25rem)*6))]';

const SURFACE_BASE = `${SURFACE_LOOK} sb:backdrop:bg-overlay sb:open:flex sb:open:flex-col sb:print:open:hidden`;

type DrawerPlacement = Exclude<DialogPlacement, 'center'>;

/** Which edge a drawer's `<dialog>` is pinned to. */
const DRAWER_EDGE_CLASS: Record<DrawerPlacement, string> = {
  'block-end': 'sb:inset-x-0 sb:top-auto sb:bottom-0',
  'inline-end': 'sb:inset-y-0 sb:start-auto sb:end-0',
  'inline-start': 'sb:inset-y-0 sb:start-0 sb:end-auto',
};

// Rounded only on the edge that is not flush with the viewport; the flush edge stays square.
// `rounded-e-*`/`rounded-s-*` are logical (they mirror alongside the drawer's own `start-0`/`end-0`);
// `rounded-t-*` is block-axis and therefore direction-independent (§5j rule 4), so it needs no logical
// counterpart.
function drawerShapeClass(placement: DrawerPlacement, widthClass: string): string {
  switch (placement) {
    case 'inline-start':
      return `sb:h-full sb:w-full ${widthClass} sb:rounded-e-surface`;
    case 'inline-end':
      return `sb:h-full sb:w-full ${widthClass} sb:rounded-s-surface`;
    case 'block-end':
      return 'sb:w-full sb:max-w-none sb:rounded-t-surface';
  }
}

// A swipeable drawer (`dialog-swipe.ts`). The `<dialog>` fills the viewport, with a scrim in place of its
// backdrop, which fades as the drawer is swiped. The scroller has two snap points: the stage, of its own size,
// with the drawer at its edge, and an empty one, which makes the room to scroll the drawer away. That one comes
// after the stage for an `inline-start` drawer and before it otherwise. It scrolls only where there is a touch screen, and not under
// reduced motion or while the drawer is `persistent`.
const SWIPE_DIALOG_CLASS =
  'sb:fixed sb:inset-0 sb:m-0 sb:size-full sb:max-h-none sb:max-w-none sb:overflow-hidden sb:border-0 sb:bg-transparent sb:p-0 sb:backdrop:bg-transparent sb:print:open:hidden';
const SWIPE_SCROLLER_CLASS =
  'sb:absolute sb:inset-0 sb:flex sb:snap-mandatory sb:overflow-hidden sb:overscroll-contain sb:[scrollbar-width:none]';
const SWIPE_STAGE_CLASS =
  'sb:flex sb:min-h-0 sb:min-w-0 sb:flex-[0_0_100%] sb:snap-start sb:snap-always';
const SWIPE_CLASSES: Record<
  DrawerPlacement,
  { readonly axis: string; readonly gone: string; readonly scrolls: string; readonly stage: string }
> = {
  'block-end': {
    axis: 'sb:flex-col sb:snap-y',
    gone: 'sb:snap-start',
    scrolls: 'sb:motion-safe:any-pointer-coarse:overflow-y-auto',
    stage: 'sb:items-end',
  },
  'inline-end': {
    axis: 'sb:snap-x',
    gone: 'sb:snap-start',
    scrolls: 'sb:motion-safe:any-pointer-coarse:overflow-x-auto',
    stage: 'sb:justify-end',
  },
  'inline-start': {
    axis: 'sb:snap-x',
    gone: 'sb:order-last sb:snap-end',
    scrolls: 'sb:motion-safe:any-pointer-coarse:overflow-x-auto',
    stage: '',
  },
};

/** The box of `dialog` that the user sees: the dialog itself, or the element a finger can swipe. */
function surfaceOf(dialog: HTMLDialogElement): HTMLElement {
  return dialog.querySelector<HTMLElement>(':scope > * > * > [data-dialog-surface]') ?? dialog;
}

// The small-viewport height containment (see the module header) is a mandatory outer ceiling
// (design-system-authoring.md §5f). The centred surface and the `block-end` sheet stop 2rem and the
// safe-area insets short of the viewport height; an `inline-start`/`inline-end` drawer is full
// height, so its ceiling is the viewport height itself (`100dvh`), which also overrides the UA's
// `max-height` for a modal dialog. It is an inline style, which always
// wins over a Tailwind `max-h-*` class on the same element (inline specificity beats any class
// selector; the two do not intersect, only one wins), so a drawer's own size-driven height preference
// cannot be a separate class; it is composed into the same `max-height` value via CSS `min()`. The
// `sm`/`md`/`lg`/`xl` ceiling below reuses the rem magnitudes `SIZE_CLASS` uses for width
// (24rem/28rem/42rem/56rem): the same size steps applied to whichever axis the placement needs,
// rather than a second, independently-tuned scale.
const BLOCK_END_HEIGHT_REM: Record<DialogSize, string> = {
  lg: '42rem',
  md: '28rem',
  sm: '24rem',
  xl: '56rem',
};

// The cap last written to each dialog. Compared instead of read back from the style: an engine
// re-serializes a `calc()`/`min()` value, so the read-back is not the string that was written.
const appliedHeightCaps = new WeakMap<HTMLElement, string>();

/** Writes the height cap onto `surface` through the CSSOM, in `dvh`, less the height in px that the
 * `keyboard` covers. Writes nothing when the cap is already in place. */
function applyOverlayHeightCap(
  surface: HTMLElement,
  size: DialogSize,
  placement: DialogPlacement,
  keyboard: number
): void {
  const viewportCap = `calc(100dvh - 2rem - env(safe-area-inset-top, 0px) - env(safe-area-inset-bottom, 0px))`;
  let cap: string;
  switch (placement) {
    case 'center':
      cap = viewportCap;
      break;
    case 'block-end':
      cap = `min(${BLOCK_END_HEIGHT_REM[size]}, ${viewportCap})`;
      break;
    case 'inline-start':
    case 'inline-end':
      cap = '100dvh';
      break;
  }
  if (keyboard > 0) cap = `min(${cap}, 100dvh - ${keyboard}px)`;
  if (appliedHeightCaps.get(surface) === cap) return;
  surface.style.setProperty('max-height', cap);
  appliedHeightCaps.set(surface, cap);
}

/** The least height, in px, the content region keeps under a header that does not scroll. */
const MIN_REGION_HEIGHT = 96;

/** The height `element` takes in the dialog's column: its box and margins. Not by its bounding box, which
 * is smaller while the dialog grows into place. */
function outerHeight(element: HTMLElement): number {
  const style = getComputedStyle(element);
  return (
    element.offsetHeight +
    Number.parseFloat(style.marginTop) +
    Number.parseFloat(style.marginBottom)
  );
}

/** The footer on `surface`, when it has one. */
function footerOf(surface: HTMLElement): HTMLElement | null {
  return surface.querySelector(':scope > [data-overlay-footer]');
}

/** Whether all of the content shows, so that nothing of it is left to read below the fold. */
function isAllShown(surface: HTMLElement, region: Element): boolean {
  const scroller = surface.hasAttribute('data-dialog-stacked') ? surface : region;
  // A pixel of rounding scrolls nothing.
  return scroller.scrollHeight <= scroller.clientHeight + 1;
}

/** Sets `data-dialog-stacked` on `surface` and its content region when the header and footer leave the
 * region less than {@link MIN_REGION_HEIGHT}, and removes it otherwise. The height compared is the
 * cap's, which does not depend on the current layout, so the two layouts cannot alternate. */
function fitOverlayHeader(surface: HTMLElement, header: HTMLElement, region: Element): void {
  const style = getComputedStyle(surface);
  const footer = footerOf(surface);
  const room =
    Number.parseFloat(style.maxHeight) -
    Number.parseFloat(style.paddingTop) -
    Number.parseFloat(style.paddingBottom) -
    outerHeight(header) -
    (footer ? outerHeight(footer) : 0);
  const stacked = room < MIN_REGION_HEIGHT;
  if (surface.hasAttribute('data-dialog-stacked') === stacked) return;
  surface.toggleAttribute('data-dialog-stacked', stacked);
  region.toggleAttribute('data-dialog-stacked', stacked);
  // The focused control may have been in view only in the previous layout.
  const focused = document.activeElement;
  if (focused !== surface && surface.contains(focused))
    focused?.scrollIntoView({ block: 'nearest' });
}

/**
 * `<sb-dialog>`: a modal dialog, or a drawer at an edge.
 *
 * ```ts
 * overlay.body = form;
 * overlay.open = true;
 * overlay.addEventListener('dialog-close', discardDraft);
 * ```
 *
 * It owns the focus trap, focus restore, Escape, the backdrop, the scroll lock of the page and the
 * accessible name. `openDialog()` and `openDrawer()` in `@statebloom/ui` create one and remove it.
 */
export class DialogElement extends /* @__PURE__ */ declaredElement(dialogDeclaration) {
  /** The dialog this element opened, until it is closed. */
  #shown: HTMLDialogElement | null = null;
  /** The element focused when the dialog opened, held until focus is restored; `null` when no
   * restore is pending. */
  #previousFocus: HTMLElement | null = null;
  /** The close by the user that waits for `beforeClose`. Another way to close the dialog drops it. */
  #exit: object | null = null;
  /** Per-instance ARIA wiring ids; see the `dialogSeq` note above for why these are not constants. */
  readonly #titleId = `sb-dialog-title-${(dialogSeq += 1)}`;
  readonly #descriptionId = `sb-dialog-description-${dialogSeq}`;
  /**
   * Counts this element's own `dialog.close()` calls whose `close` event has not arrived yet; each
   * event consumes one, so {@link #handleNativeClose} ignores it. The browser fires that event in a
   * later task, so a close, re-open and close before either event arrives leaves two pending. Not
   * reset on open: the earlier events are still queued.
   */
  #pendingOwnCloseEvents = 0;
  /** The dialog recorded with {@link addOpenModal}, until it closes. */
  #openModal: HTMLDialogElement | null = null;
  /** Re-runs {@link fitOverlayHeader} when the dialog, its header or its footer changes size. */
  #headerObserver: ResizeObserver | null = null;
  /** Ends the watch that makes the content region a Tab stop while it scrolls. */
  #stopScrollWatch: Dispose | null = null;
  /** Whether a finger can swipe the dialog away. It changes the structure around the content, so it is settled
   * when the dialog opens. */
  #swipes = false;
  /** Watches for that swipe while the dialog is open. */
  #swipe: Swipe | undefined;
  /** The edge the drawer was last rendered at. */
  #edge: DialogPlacement = 'center';
  /** Set during a close request for a drawer that has been swiped off the screen. */
  #gone = false;
  /** The animations of the last enter or exit. */
  #motion: readonly Animation[] = [];
  /** The one of them that fades the backdrop in. */
  #backdropEnter: Animation | undefined;
  /** The closed dialog that is fading out. */
  #leaving: HTMLDialogElement | null = null;

  public override disconnectedCallback(): void {
    super.disconnectedCallback();
    this.#hideAndRestoreFocus();
    this.#endMotion();
  }

  protected override optionChanged(name: string): void {
    if (name === 'open' && !this.open) this.#hideAndRestoreFocus();
  }

  // The height cap is written right after the commit, in the same task, so the dialog is never
  // painted without it.
  protected override updated(): void {
    const dialog = this.querySelector('dialog');
    // A required option was cleared, and the dialog is gone.
    if (this.#shown !== null && this.#shown !== dialog) this.#hideAndRestoreFocus();
    if (dialog === null) return;
    const surface = surfaceOf(dialog);
    applyOverlayHeightCap(surface, this.size, this.placement, this.#swipe?.keyboard() ?? 0);
    if (this.open && this.#shown === null && !dialog.open) this.#show(dialog, surface);
    // The other edge has its snap points in another place.
    else if (this.#edge !== this.placement) this.#swipe?.rest();
    this.#edge = this.placement;
    // One rendered now or since the dialog opened. Observing one again does nothing.
    const footer = footerOf(surface);
    if (footer) this.#headerObserver?.observe(footer);
  }

  /** Close for a reason that is not the user's: nobody is told. Does nothing while closed; a close by
   * the user has let go of the dialog before it tells anyone, and restores focus itself. */
  #hideAndRestoreFocus(): void {
    if (this.#shown === null) return;
    this.#hide();
    this.#restoreFocus();
  }

  /** Close the dialog, and release the toast stack, the live regions and the scroll lock it held. */
  #hide(): void {
    this.#exit = null;
    const dialog = this.#shown;
    // One the browser has closed may have been off the screen since.
    const visible = dialog?.open === true;
    this.#closeOwnDialog();
    this.#releaseOpenModal();
    if (dialog === null) return;
    this.#shown = null;
    releaseScrollLock();
    this.#swipe?.dispose();
    this.#swipe = undefined;
    this.#headerObserver?.disconnect();
    this.#headerObserver = null;
    this.#stopScrollWatch?.();
    this.#stopScrollWatch = null;
    if (visible && dialog.isConnected && this.#animates(dialog)) this.#playExit(dialog);
  }

  /** Whether the element animates `dialog` itself. A drawer is its opener's to slide. */
  #animates(dialog: HTMLDialogElement): boolean {
    return this.placement === 'center' && this.beforeClose === undefined && canAnimate(dialog);
  }

  /** Shows the closed `dialog` once more while it fades out. It is `inert`, and its backdrop, as that of
   * any popover, takes no pointer, so the page has all input. */
  #playExit(dialog: HTMLDialogElement): void {
    // Before it is shown: showing a dialog as a popover focuses it otherwise.
    dialog.inert = true;
    dialog.setAttribute('popover', 'manual');
    togglePlatformPopover(dialog, true);
    this.#leaving = dialog;
    leaving += 1;
    const backdrop = fadeBackdrop(dialog, 'out');
    const exit = playExit(dialog, ORIGIN);
    this.#motion = [...this.#motion, exit, ...(backdrop ? [backdrop] : [])];
    const end = (): void => {
      if (this.#motion.includes(exit)) this.#endMotion();
    };
    exit.finished.then(end, end);
  }

  /** Ends the enter or exit in flight, and hides a dialog that was fading out. */
  #endMotion(): void {
    for (const animation of this.#motion) animation.cancel();
    this.#motion = [];
    this.#backdropEnter = undefined;
    const dialog = this.#leaving;
    if (dialog === null) return;
    this.#leaving = null;
    leaving -= 1;
    togglePlatformPopover(dialog, false);
    dialog.removeAttribute('popover');
    dialog.inert = false;
  }

  /** Returns focus once per open: to the element focused before the dialog opened when it is still
   * in the document and takes focus, else to `fallbackFocus`, else to the main landmark. */
  #restoreFocus(): void {
    const previous = this.#previousFocus;
    if (previous === null) return;
    this.#previousFocus = null;
    if (previous.isConnected && focusTook(previous)) return;
    const fallback = this.fallbackFocus?.();
    if (fallback && focusTook(fallback)) return;
    focusMainLandmark();
  }

  /** Close the inner dialog on the element's own behalf, marking the `close` event it fires as
   * expected. The attribute fallback fires no event, so it sets no mark. */
  #closeOwnDialog(): void {
    const dialog = this.#shown;
    if (!dialog?.open) return;
    if (typeof dialog.close === 'function') {
      this.#pendingOwnCloseEvents++;
      dialog.close();
    } else {
      dialog.removeAttribute('open');
    }
  }

  /** Drops this element's dialog from the open modal dialogs, which sends the toast stack and live
   * regions it hosted to the next modal down or back home, synchronously. Idempotent. */
  #releaseOpenModal(): void {
    const dialog = this.#openModal;
    if (dialog === null) return;
    this.#openModal = null;
    removeOpenModal(dialog);
  }

  #show(dialog: HTMLDialogElement, surface: HTMLElement): void {
    // The backdrop of a dialog that is fading out already dims the page: a second one that fades in would
    // let the page flash between two dialogs.
    const dimmed = leaving > 0;
    this.#endMotion();
    this.#previousFocus = (document.activeElement as HTMLElement | null) ?? document.body;
    const modal = typeof dialog.showModal === 'function';
    if (modal) {
      dialog.showModal();
    } else {
      dialog.setAttribute('open', '');
    }
    this.#shown = dialog;
    acquireScrollLock();
    // Before anything is measured or focused, since it puts the drawer where it rests.
    if (this.#swipes) {
      this.#swipe = createSwipe(
        surface,
        () => this.placement,
        (gone) => this.#requestClose(dialog, gone),
        (keyboard) => applyOverlayHeightCap(surface, this.size, this.placement, keyboard)
      );
    }
    const contentRegion = this.querySelector<HTMLElement>('[data-dialog-content]');
    const header = surface.querySelector<HTMLElement>(':scope > header');
    if (header && contentRegion) this.#watchHeader(dialog, surface, header, contentRegion);
    if (contentRegion) {
      // Stacked, the surface is the scroller and the region's arrow keys scroll it. An empty region
      // is no stop either way.
      this.#stopScrollWatch = watchScrollStop(contentRegion, () =>
        contentRegion.hasAttribute('data-dialog-stacked') && contentRegion.textContent?.trim()
          ? surface
          : contentRegion
      );
    }
    // Initial focus: the first of these that takes it, so focus always lands inside the dialog. An
    // `[autofocus]` element was already focused by `showModal()`; it is focused again rather than
    // overridden, which also covers the non-modal fallback.
    const autofocus = dialog.querySelector<HTMLElement>('[autofocus]');
    // Without a target of the caller's the dialog opens at its top, also when it was scrolled before.
    // Not otherwise: `showModal()` has scrolled to the `[autofocus]` element, and focusing it again
    // does not.
    if (!this.initialFocus && !autofocus) {
      surface.scrollTop = 0;
      if (contentRegion) contentRegion.scrollTop = 0;
    }
    // In a long text the first Tab stop of the body is at its end, which would open the dialog there
    // (#665). The footer is in view however long the text is, so its action takes the focus only when
    // all of the text shows: nobody accepts by pressing Enter at once what they could not read.
    const first = contentRegion && firstTabbable(contentRegion);
    const footer = footerOf(surface);
    const action =
      footer && contentRegion && isAllShown(surface, contentRegion) ? firstTabbable(footer) : null;
    const targets = [
      this.initialFocus,
      autofocus,
      first ? (isInView(first, dialog) ? first : null) : action,
      this.querySelector<HTMLElement>('[data-dialog-close]'),
      // A page can hide the close button. Content that scrolls then takes focus at its top, where the
      // arrow keys scroll it.
      contentRegion,
    ];
    for (const target of targets) {
      if (!target) continue;
      if (modal && (restoresCaret(target) || controlsSelectedRow(target)) && isTabbable(target)) {
        this.#focusOnceLaidOut(dialog, target);
        break;
      }
      if (focusTook(target)) break;
    }
    // Recorded after focus is placed: the toast stack and live regions that move in never hold it.
    if (modal) {
      this.#openModal = dialog;
      addOpenModal(dialog);
    }
    // Last, so that everything above measured the dialog where it rests.
    if (this.#animates(dialog)) {
      this.#backdropEnter = dimmed ? undefined : fadeBackdrop(dialog, 'in');
      this.#motion = [
        playEnter(dialog, ORIGIN),
        ...(this.#backdropEnter ? [this.#backdropEnter] : []),
      ];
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
  #focusOnceLaidOut(dialog: HTMLDialogElement, target: HTMLElement): void {
    (document.activeElement as HTMLElement | null)?.blur();
    requestAnimationFrame(() => {
      requestAnimationFrame(() => {
        if (topmostOpenModal() !== dialog || document.activeElement !== document.body) return;
        if (restoresCaret(target)) {
          const { autofocus } = target;
          target.autofocus = true;
          const reached = this.#backdropEnter?.currentTime;
          this.#closeOwnDialog();
          dialog.showModal();
          // A box that was not rendered has lost its scroll position.
          this.#swipe?.rest();
          this.#resumeBackdrop(dialog, reached);
          target.autofocus = autofocus;
          notifyOpenModals(true);
        }
        focusTook(target);
      });
    });
  }

  /** Goes on with the backdrop's fade from `reached`: the dialog was opened again in place, with a new
   * `::backdrop`, and Chromium drops the animation of the old one. */
  #resumeBackdrop(dialog: HTMLDialogElement, reached: CSSNumberish | null | undefined): void {
    const previous = this.#backdropEnter;
    if (previous === undefined) return;
    previous.cancel();
    this.#backdropEnter = fadeBackdrop(dialog, 'in');
    if (this.#backdropEnter === undefined) return;
    this.#backdropEnter.currentTime = reached ?? 0;
    this.#motion = [...this.#motion, this.#backdropEnter];
  }

  // Fitted once at open, before focus is placed, so the focused control is scrolled into view in the
  // layout it will be seen in.
  #watchHeader(
    dialog: HTMLDialogElement,
    surface: HTMLElement,
    header: HTMLElement,
    region: Element
  ): void {
    fitOverlayHeader(surface, header, region);
    if (typeof ResizeObserver === 'undefined') return;
    this.#headerObserver?.disconnect();
    this.#headerObserver = new ResizeObserver(() => {
      if (dialog.open) fitOverlayHeader(surface, header, region);
    });
    this.#headerObserver.observe(surface);
    this.#headerObserver.observe(header);
  }

  // The dismissal entry point (Escape via `#handleCancel`, backdrop via `#handleBackdropClick`, the
  // header close button's `@click`). The branch is explicit rather than an unconditional
  // `await this.beforeClose?.()`: making this method `async` would put a microtask tick between the
  // dismissal and `dialog.close()` for every overlay, including those that never asked for a hook.
  // With the branch, an overlay without a hook runs `#finishClose` on the same synchronous tick
  // (pinned by the "SAME synchronous tick" test in `dialog.a11y.test.ts`), and only an
  // opt-in caller defers.
  readonly #handleClose = (): void => {
    const { beforeClose } = this;
    // A drawer that has been swiped away has no exit left to play.
    if (beforeClose === undefined || this.#gone) {
      this.#finishClose();
      return;
    }
    // The dialog stays `[open]` (and therefore interactive) for the hook's duration, so guard against
    // a second dismissal arriving mid-exit, a window the synchronous path does not have.
    if (this.#exit !== null) return;
    const exit = (this.#exit = {});
    void this.#runBeforeClose(beforeClose).then(() => {
      if (this.#exit === exit) this.#finishClose();
    });
  };

  /** Await the caller's hook, swallowing any failure: a broken exit animation must not leave an
   * overlay stranded open. Separate from {@link #handleClose} so that method stays synchronous. */
  async #runBeforeClose(beforeClose: () => Promise<void> | void): Promise<void> {
    try {
      await beforeClose();
    } catch {
      // Ignored: fall through to the close below.
    }
  }

  /** Asks for the close that a swipe is for, as Escape does: {@link #handleCancel} decides, so a `persistent`
   * dialog stays. `gone` says that the drawer has left the screen. */
  #requestClose(dialog: HTMLDialogElement, gone: boolean): void {
    this.#gone = gone;
    if (typeof dialog.requestClose === 'function') dialog.requestClose();
    else dialog.dispatchEvent(new Event('cancel', { cancelable: true }));
    this.#gone = false;
  }

  // Do not replace `dialog.close()` in `#closeOwnDialog` with `dialog.requestClose()`.
  // `dialog.close()` closes unconditionally and fires only `close`. `dialog.requestClose()` instead
  // fires the same cancelable `cancel` event Escape triggers, synchronously, before closing; a
  // listener calling `event.preventDefault()` during that dispatch vetoes the close (observed in
  // Chromium via Playwright).
  //
  // `#finishClose` is reached only after the close decision is final: `#handleClose` has either had no
  // hook to await or has awaited `beforeClose` to completion. `requestClose()` here would fire another
  // `cancel` event through `#handleCancel` (wired to this dialog's `@cancel`), which unconditionally
  // `preventDefault()`s and then, unless `persistent`, calls `#handleClose()` again: a re-entrant close
  // cycle for every dismissal.
  //
  // Using `requestClose()` as the sole close entry point instead does not work either: its veto is a
  // synchronous-cancelable event (`preventDefault()` only has effect while the listener is still
  // running), whereas `beforeClose` is an async, awaited seam that holds the dialog open, painted, and
  // focus-trapped for an animation's whole duration. A synchronous veto cannot express "hold open
  // until this promise settles".
  //
  // The one thing `requestClose()` adds over `close()`, a "was this close request
  // user/browser-initiated" signal via the vetoable `cancel` event, is needed only for a swipe
  // (`#requestClose`): every other close path
  // (Escape via the dialog's native `cancel`, backdrop click, the header close button, `open`
  // cleared from code, and a native close observed through `#handleNativeClose`) is an explicit, named JS
  // entry point in this file.
  /** The end of a close by the user: close the dialog, clear `open`, announce it, and restore focus
   * last, so that `fallbackFocus` finds what the listener put there. A listener may remove the element. */
  #finishClose(): void {
    this.#hide();
    this.open = false;
    this.emit('dialog-close');
    this.#restoreFocus();
  }

  // Native `cancel` fires on Escape. Always preventDefault so the dialog's own close path is used;
  // only propagate to `#handleClose` when the overlay is not `persistent`. A non-cancelable `cancel` is the
  // browser announcing that it will close the dialog regardless (it allows one veto per user
  // activation), so it is a real close request even for a `persistent` overlay. A `cancel` of the content
  // bubbles here too, such as the one of a file input whose picker was dismissed, and asks for nothing.
  readonly #handleCancel = (event: Event): void => {
    if (event.target !== event.currentTarget) return;
    event.preventDefault();
    if (!this.persistent || !event.cancelable) this.#handleClose();
  };

  // The dialog's native `close` event. The element's own `dialog.close()` calls mark their event as
  // expected; any other close (`<form method="dialog">`, outside script, a browser-forced close the
  // cancel path did not already handle) completes here without `beforeClose`, since the surface is
  // already hidden. Ignored when the dialog is open again and once the element has let go of it. While a
  // `beforeClose` hook is pending, its `#finishClose` completes the close once; only the hosted toast
  // stack and live regions leave the hidden dialog now. A `close` that bubbled up from the content is not
  // the dialog's.
  readonly #handleNativeClose = (event: Event): void => {
    if (event.target !== event.currentTarget) return;
    if (this.#pendingOwnCloseEvents > 0) {
      this.#pendingOwnCloseEvents--;
      return;
    }
    if (this.#shown === null || this.#shown.open) return;
    this.#releaseOpenModal();
    if (this.#exit === null) this.#finishClose();
  };

  // `event.target === dialog` is true both for a genuine `::backdrop` click and for a click landing on
  // the dialog's own surface that isn't inside a child, e.g. the `p-6` padding, or the gaps between
  // the header/content children. Without a coordinate check, missing a button by a few px, or
  // clicking to deselect text inside the dialog, would close it and discard whatever state the (often
  // form-carrying) content held. Hit-testing the pointer against the dialog's
  // `getBoundingClientRect()` is the standard `<dialog>` idiom for telling a real
  // outside-the-surface backdrop click apart from a click on the dialog's own padding/whitespace.
  // Strict inequalities so a click exactly on the boundary counts as inside (no dismissal), the
  // conservative choice, since accidental dismissal is what this guards against.
  // A press-inside-then-drag-outside gesture (a text-selection drag: pointerdown on the surface,
  // release on the backdrop) retargets its click to the dialog with outside coordinates, so the
  // coordinate test alone would read it as a backdrop click. `#handleBackdropPointerDown` records
  // whether the press began inside the surface (a child, or the dialog's own padding); the click
  // consumes the flag and does not dismiss when it was set. A click with no preceding pointerdown
  // (programmatic/keyboard activation) keeps the coordinate-only behaviour.
  // A consumer's own panel element that is a plain HTMLElement, not an `DialogElement`,
  // needs its own copy of this logic; there is no shared export (the public surface is frozen).
  #pressStartedInside = false;

  #isOutsideSurface(dialog: HTMLDialogElement, event: MouseEvent): boolean {
    const surface = surfaceOf(dialog);
    // Around a surface that can be swiped is its stage, which fills the viewport.
    if (event.target !== (surface === dialog ? dialog : surface.parentElement)) {
      return false;
    }
    const rect = surface.getBoundingClientRect();
    return (
      event.clientX < rect.left ||
      event.clientX > rect.right ||
      event.clientY < rect.top ||
      event.clientY > rect.bottom
    );
  }

  readonly #handleBackdropPointerDown = (event: PointerEvent): void => {
    if (!startsPress(event)) return;
    const dialog = this.querySelector('dialog');
    this.#pressStartedInside = dialog !== null && !this.#isOutsideSurface(dialog, event);
  };

  readonly #handleBackdropClick = (event: MouseEvent): void => {
    const pressStartedInside = this.#pressStartedInside;
    this.#pressStartedInside = false;
    if (this.persistent || pressStartedInside) {
      return;
    }
    const dialog = this.querySelector('dialog');
    if (dialog && this.#isOutsideSurface(dialog, event)) {
      this.#handleClose();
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
  readonly #handleKeydown = (event: KeyboardEvent): void => {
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

  /** `panel` on a surface that a finger can swipe out of the scroller around it. */
  #swipeScroller(panel: TemplateResult, shape: string): TemplateResult {
    // A drawer that is open stays in its scroller when it is moved to the centre, and no longer scrolls.
    const classes = this.placement === 'center' ? undefined : SWIPE_CLASSES[this.placement];
    return html`
      <div class="sb:absolute sb:inset-0 sb:bg-overlay sb:forced-color-adjust-none"></div>
      <div class=${cx(SWIPE_SCROLLER_CLASS, classes?.axis, !this.persistent && classes?.scrolls)}>
        <div class=${cx('sb:flex-none sb:snap-always', classes?.gone)}></div>
        <div class=${cx(SWIPE_STAGE_CLASS, classes?.stage)}>
          <div
            class=${cx('sb:flex sb:min-h-0 sb:min-w-0 sb:flex-col', shape, SURFACE_LOOK, this.rootClass)}
            data-dialog-surface
          >
            ${panel}
          </div>
        </div>
      </div>
    `;
  }

  protected override template(): TemplateResult {
    const size = SIZE_CLASS[this.size];
    const {
      placement,
      testId,
    }: { readonly placement: DialogPlacement; readonly testId?: string | undefined } = this; // parse-once-exempt: a test id (data-testid)
    // The true branch is the centered surface, which is the default; the false
    // branch is reached only for the three edge values. Its width leaves a 1rem gutter on each side:
    // the size's `max-w-*` replaces the browser's own `max-width` gutter for a `<dialog>`.
    const shape =
      placement === 'center'
        ? `sb:m-auto sb:w-[calc(100%-2rem)] ${size} sb:rounded-surface`
        : drawerShapeClass(placement, size);
    if (this.#shown === null) this.#swipes = this.swipeable && placement !== 'center';
    // At the end of the content a finger goes on to swipe the drawer.
    const overscroll = this.#swipes ? 'sb:overscroll-auto' : 'sb:overscroll-contain';
    const panel = html`
      <header class="sb:mb-4 sb:flex sb:shrink-0 sb:items-start sb:justify-between sb:gap-4">
        <div class="sb:min-w-0 sb:space-y-1 sb:wrap-anywhere">
          <h2
            class="sb:text-xl sb:font-semibold sb:text-[color:var(--sb-app-fg)] sb:last:m-0"
            id=${this.#titleId}
          >
            ${this.heading}
          </h2>
          ${
            this.description
              ? html`<p
                  class="sb:m-0 sb:text-sm sb:text-[color:var(--sb-text-muted)]"
                  data-overlay-description
                  id=${this.#descriptionId}
                >
                  ${this.description}
                </p>`
              : nothing
          }
        </div>
        <button
          aria-label=${this.text.close}
          class="sb:flex sb:h-8 sb:min-h-[var(--sb-target-min,24px)] sb:w-8 sb:min-w-[var(--sb-target-min,24px)] sb:shrink-0 sb:items-center sb:justify-center sb:rounded-full sb:border sb:border-transparent sb:bg-transparent sb:font-[family-name:inherit] sb:text-sm sb:text-[color:var(--sb-text-muted)] sb:hover:bg-[color:var(--sb-surface-muted)] sb:hover:text-[color:var(--sb-app-fg)] sb:active:translate-y-px sb:active:bg-[color:var(--sb-surface-muted)] sb:active:text-[color:var(--sb-app-fg)]"
          data-dialog-close
          type="button"
          @click=${this.#handleClose}
        >
          ✕
        </button>
      </header>
      <div
        class="sb:-m-[calc(var(--sb-focus-ring-width,2px)+2px)] sb:min-h-0 sb:flex-1 sb:overflow-y-auto ${overscroll} sb:p-[calc(var(--sb-focus-ring-width,2px)+2px)] sb:scroll-p-[calc(var(--sb-focus-ring-width,2px)+2px)] sb:data-[dialog-stacked]:flex-none sb:data-[dialog-stacked]:overflow-visible"
        data-dialog-content
      >
        ${this.body}
      </div>
      ${
        this.footer === undefined
          ? nothing
          : html`<div class="sb:mt-4 sb:shrink-0" data-overlay-footer>${this.footer}</div>`
      }
    `;
    const content = this.#swipes ? this.#swipeScroller(panel, shape) : panel;
    return html`
      <dialog
        aria-describedby=${this.description ? this.#descriptionId : nothing}
        aria-labelledby=${this.#titleId}
        class=${
          this.#swipes
            ? SWIPE_DIALOG_CLASS
            : cx(
                placement === 'center' ? '' : `sb:fixed sb:m-0 ${DRAWER_EDGE_CLASS[placement]}`,
                shape,
                SURFACE_BASE,
                this.rootClass
              )
        }
        data-testid=${testId ?? 'dialog'}
        role=${ifDefined(this.alert ? 'alertdialog' : undefined)}
        @cancel=${this.#handleCancel}
        @close=${this.#handleNativeClose}
        @click=${this.#handleBackdropClick}
        @pointerdown=${this.#handleBackdropPointerDown}
        @pointermove=${this.#handleBackdropPointerDown}
        @keydown=${this.#handleKeydown}
      >
        ${content}
      </dialog>
    `;
  }
}

/** StateBloom's default tag for the modal overlay (the `sb-*` prefix, ADR-0006 §2). A host registers
 * under another tag by passing it to {@link defineDialog}. */
export const DIALOG_DEFAULT_TAG = 'sb-dialog';

/**
 * Register {@link DialogElement} under `tag` (default {@link DIALOG_DEFAULT_TAG}). Caller-invoked,
 * so importing the module has no `customElements.define` side-effect and stays tree-shake-safe (like
 * `defineTooltip()`). Guarded + idempotent via `defineElement`.
 */
export function defineDialog(tag: `${string}-${string}` = resolveTag('dialog')): void {
  defineElement(tag, DialogElement);
}

// The default-prefix tag (see `accordion.ts`).
declare global {
  interface HTMLElementEventMap {
    'dialog-close': CustomEvent<null>;
  }
  interface HTMLElementTagNameMap {
    'sb-dialog': DialogElement;
  }
}
