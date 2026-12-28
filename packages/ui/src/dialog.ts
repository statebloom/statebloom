// Dialog primitive: `dialog(options) => DialogHandle` and its interrupting sibling
// `alertDialog(options)`, both composed on `@statebloom/view`'s `OverlayElement`. Design reasoning:
// packages/ui/DESIGN.md, "dialog.ts".
//
// Pattern: WAI-ARIA APG "Dialog (Modal)" (https://www.w3.org/WAI/ARIA/apg/patterns/dialog-modal/)
// and "Alert and Message Dialogs" (https://www.w3.org/WAI/ARIA/apg/patterns/alertdialog/).
//
// `OverlayElement` owns the modal contract: the native `<dialog>` + `showModal()`, the focus trap and
// restore, Escape, the backdrop hit-test, labelling, and small-viewport containment. This module adds
// only:
//   1. The imperative open/update/destroy seam ({@link DialogHandle}), tag-agnostic.
//   2. The role: `dialog()` sets no `role`; `alertDialog()` sets `role="alertdialog"`.
//   3. The body, an optional muted `message` and arbitrary `body`, and the footer under it, the
//      right-aligned `actions` built from `button()`. The footer does not scroll with the body.
//
// Rules:
//   - {@link DialogAction.label} is required with no default: action labels are call-site copy.
//     The overlay's message provider is not extended for them.
//   - `alertDialog()` does not force `persistent`, which is false by default for both. It differs
//     from `dialog()` only by its role and a required `description`.
//   - Tag ownership: nothing registers at module load. `dialog()` takes `options.tag` (default
//     `OVERLAY_DEFAULT_TAG`) and calls the guarded, idempotent `defineOverlay(tag)`. A host that
//     bound `OverlayElement` to its own tag must pass that tag.
//   - No tone axis, no `h-*` on a text-bearing node, no `aria-live`: announcements go through the
//     shared `announcer.ts`.
import {
  html,
  keyedRepeat,
  nothing,
  tag as resolveTag,
  type TemplateResult,
} from '@statebloom/view';
import { defineOverlay, type OverlayElement, type OverlaySize } from '@statebloom/view/overlays';
import type { OverlayMessages } from '@statebloom/view/messages';
import { button, type ButtonEventHandlers, type ButtonOptions } from './button.js';
import { cn } from './cn.js';
import { createOverlayContainers, setOverlayOptions } from './overlay-options.js';

/**
 * One footer action. Every `button()` option except its event channels is accepted verbatim
 * (`variant`/`size`/`tone`/`disabled`/`loading`/`testId`/`class`/…), so an action is styled with the
 * same vocabulary as any other button in the system; there is no parallel dialog-only enum.
 * The handlers are replaced by {@link DialogAction.onSelect}, which the dialog owns. An action that
 * shows only an icon gets its name from `attrs: { 'aria-label': … }`. `type` defaults to
 * `'button'`; `type: 'submit'` with `form: '<form id>'` submits a form inside the dialog body natively
 * (constraint validation + `FormData`) even though the footer is a sibling of the body.
 */
export interface DialogAction extends Omit<ButtonOptions, 'label' | keyof ButtonEventHandlers> {
  /** Visible content: a string, or any lit-renderable value (e.g. an icon plus a label). An `update()`
   * knows an action again by its `id`, else by this label, and then keeps its button and the focus on
   * it. Give an `id` to an action whose label changes or is a template built for each update. */
  readonly label: unknown;
  /**
   * Invoked on activation. May be async; a returned promise is intentionally not awaited by the
   * dialog (the caller owns its own in-flight state via {@link ButtonOptions.loading}).
   *
   * **The caller must catch its own rejections.** `dialogActionButton` only guards against an
   * outright unhandled rejection (it logs one via `console.error` if nothing else catches first; see
   * that function); it does not surface anything to the user. A rejected `onSelect` otherwise leaves
   * the dialog as it was: still open, the action still clickable, with no visible feedback. Report
   * failure in the caller (a toast, a store notice, or an inline retry state) before the action's
   * promise settles. A toast raised while the dialog is open is shown, operable and announced inside
   * it: `@statebloom/view`'s toaster and `announce()` regions move into the topmost open modal dialog
   * until it closes. A toast still auto-dismisses, so a failure the user must fix inside the dialog
   * also wants a durable inline error in the body.
   *
   * This is a deliberate boundary: what "the action failed" should look like (a toast? an inline
   * error? a retry banner?) is app policy, and `@statebloom/ui` is a published, app-agnostic layer
   * that cannot decide it.
   */
  readonly onSelect: () => void | Promise<void>;
}

/** Options for `dialog()`. */
export interface DialogOptions {
  /** Footer actions, laid out `justify-end`. The footer stays in view under the scrolling content, and
   * scrolls with it in a panel too low for both. Omit (or pass an empty array) for no footer at all. */
  readonly actions?: readonly DialogAction[];
  /** Arbitrary content under the message. Any lit-renderable value. */
  readonly body?: unknown;
  /**
   * Escape-hatch extra classes on the body stack: **the override contract** (§3). Merged last
   * through `cn`. Once `@statebloom/ui/merge` is loaded, a conflicting consumer utility
   * deterministically beats the primitive's own default (e.g. `class: 'space-y-3'` replaces the
   * built-in `space-y-6`). Classes of the panel go in {@link DialogOptions.rootClass}.
   */
  readonly class?: string;
  /**
   * The dialog's accessible description, rendered as the overlay's own subtitle under the title and
   * wired as `aria-describedby`. Distinct from {@link DialogOptions.message}, which is body copy.
   */
  readonly description?: string;
  /**
   * Where focus goes when the dialog closes (or is destroyed) and the element focused before it
   * opened has left the document or cannot take focus, for example a "Delete" confirmation opened
   * from the row it deletes. Called at that moment, so it can return an element that exists only
   * after the change. Without it, or when it returns nothing focusable, focus goes to the page's
   * `<main>` landmark.
   */
  readonly fallbackFocus?: () => HTMLElement | null | undefined;
  /** Visible title, and the dialog's accessible name. */
  readonly heading: string;
  /**
   * The element to focus when the dialog opens: the element itself (one you put in `body`), or the
   * `id` of one in the dialog, which is how to name a footer action (give the action an `id`). Use
   * it to start an alert dialog on its safe action when the destructive one comes first. Without it,
   * or when no element in the dialog has that id, focus goes to an element with the `autofocus`
   * attribute, else to the first Tab stop in the body if it is in view without scrolling, else to the
   * close button. Where the body has no Tab stop, the first action takes the focus if the body is in
   * view as a whole, and the close button if any of it is below the fold, so that nobody accepts a
   * text they have not read by pressing Enter. The dialog opens at the top of its content. Where the
   * page hides the close button, the content takes focus.
   */
  readonly initialFocus?: string | HTMLElement;
  /**
   * Supporting copy at the top of the body stack, rendered as a muted `<p data-dialog-message>`. This
   * body content does not provide the dialog's accessible description; use {@link DialogOptions.description}
   * for that (and `alertDialog()` requires it).
   */
  readonly message?: string;
  /** Overrides the built-in text: the name of the close button. */
  readonly messages?: Partial<OverlayMessages>;
  /**
   * Called once after the dialog closes by any route: close control, Escape (including a
   * browser-forced close of a `persistent` dialog), backdrop, or a native close such as a
   * `<form method="dialog">` submission. Not called by {@link DialogHandle.destroy}.
   *
   * **The caller must call the returned {@link DialogHandle}'s `destroy()` from inside this
   * callback**: a close by the user hides the dialog and never removes the overlay element, so that
   * a page can open its own `<sb-overlay>` again.
   */
  readonly onClose: () => void;
  /**
   * Keeps the dialog open on a click on the backdrop, and on Escape while the browser allows it. After
   * repeated Escape presses the browser closes a modal dialog itself; that forced close is reported
   * through {@link DialogOptions.onClose}.
   */
  readonly persistent?: boolean;
  /**
   * Classes of the panel, on the `<dialog>`: its padding, border and radius. The padding is also the
   * token `--sb-overlay-padding`.
   */
  readonly rootClass?: string;
  /** Width preset, passed straight through to the overlay. Default `md`. */
  readonly size?: OverlaySize;
  /**
   * Tag to create and (idempotently) register the overlay element under. Default
   * `OVERLAY_DEFAULT_TAG` (`sb-overlay`).
   *
   * **A host that has already bound `OverlayElement` to its own tag must pass that tag.** This is a
   * constraint imposed by the platform itself: `CustomElementRegistry`
   * rejects registering one constructor under a second name with `NotSupportedError`, and
   * `defineElement`'s idempotency guard only covers the reverse case (same name, same constructor).
   * So leaving this at its default on a page that already registered `sb-overlay` would throw on the
   * first `dialog()` call.
   */
  readonly tag?: `${string}-${string}`;
  /** `data-testid` placed on the `<dialog>`, the E2E/unit selection hook. */
  readonly testId?: string;
}

/**
 * {@link DialogOptions} with `description` promoted to required: the type-level half of APG's
 * "an alertdialog's message is referenced by `aria-describedby`" expectation.
 */
export interface AlertDialogOptions extends Omit<DialogOptions, 'description'> {
  readonly description: string;
}

/** Imperative handle over an open dialog. */
export interface DialogHandle {
  /** Close the dialog, restore focus, and remove the element. Does not fire `onClose`. Idempotent. */
  destroy: () => void;
  /** Merge new options and show them at the end of the current task. */
  update: (partial: Partial<DialogOptions>) => void;
}

// `space-y-6` between the message and the body. The actions wrap, since the footer does not scroll
// sideways.
const dialogBodyClass = 'space-y-6';
const dialogActionsClass = 'flex flex-wrap justify-end gap-3';
// `last:`, so that the spacing of the body stack still holds under a message that something follows.
const dialogMessageClass = 'text-sm text-text-muted last:my-0';

// The `.catch` is a safety net for a caller that does not catch its own `onSelect` rejection: without
// it a rejecting promise would be an unhandled rejection with no signal anywhere. It only logs via
// `console.error`, never a toast or other user-facing surface: this is the generic `@statebloom/ui`
// layer, which cannot decide what "the action failed" should look like in an application (that is the
// caller's job, per `DialogAction.onSelect`'s docstring).
//
// `onSelect()` itself is called synchronously, on the same tick as the click; only the `.catch` is
// deferred. A caller may rely on this: a confirm action that runs `close(); return onConfirm();`
// destroys the dialog synchronously, before `onConfirm` runs. Wrapping the call itself in a
// `.then(onSelect)` (rather than wrapping its result in `Promise.resolve(onSelect())`) would push that
// call into a microtask and break the synchronous-tick contract; `Promise.resolve(value)` only defers
// how the eventual value resolves, not the synchronous evaluation of `onSelect()` that produces it.
//
// The outer `try`/`catch` covers the one path `Promise.resolve(onSelect())` does not: a synchronous
// throw from a non-async `onSelect` happens while evaluating that expression's argument, before
// `Promise.resolve` is reached, so it would otherwise propagate out of this click handler as an
// uncaught exception rather than the same "action failed" signal an async rejection gets. Both paths
// go to the same `console.error` call so a caller (or a test) has one shape to check.
function dialogActionButton(action: DialogAction): TemplateResult {
  const { label, onSelect, ...buttonOptions } = action;
  const reportRejection = (error: unknown): void => {
    console.error('[dialogActionButton] onSelect rejected', error);
  };
  return button(
    {
      ...buttonOptions,
      onClick: () => {
        try {
          void Promise.resolve(onSelect()).catch(reportRejection);
        } catch (error: unknown) {
          reportRejection(error);
        }
      },
    },
    label
  );
}

/** The message and body of a dialog, exported for a consumer that wants the same shape in the `body` of
 * an overlay it opened itself. {@link dialogFooter} gives its `footer`. */
export function dialogBody(options: DialogOptions): TemplateResult {
  const { body, class: extra, message } = options;
  return html`<div class=${cn(dialogBodyClass, extra)}>
    ${message ? html`<p class=${dialogMessageClass} data-dialog-message>${message}</p>` : nothing}
    ${body ?? nothing}
  </div>`;
}

/** The row of actions of a dialog, for the `footer` of an overlay, or `undefined` without actions. */
export function dialogFooter(options: DialogOptions): TemplateResult | undefined {
  const { actions } = options;
  if (!actions || actions.length === 0) return undefined;
  return html`<div class=${dialogActionsClass} data-dialog-actions>
    ${keyedRepeat(actions, ({ id, label }) => id ?? label, dialogActionButton)}
  </div>`;
}

function openDialog(options: DialogOptions, alert: boolean): DialogHandle {
  const tag = options.tag ?? resolveTag('overlay');
  // Caller-invoked (never a module-load side effect), guarded and idempotent; see the file header.
  defineOverlay(tag);

  let current = options;
  const containers = createOverlayContainers();
  const element = document.createElement(tag) as OverlayElement;
  setOverlayOptions(element, containers, current);
  element.alert = alert;
  element.addEventListener('overlay-close', (event) => {
    // One from an overlay in the body bubbles through this one.
    if (event.target === element) current.onClose();
  });
  // It opens as it enters the document.
  element.open = true;
  document.body.append(element);

  return {
    // An overlay that leaves the document closes and restores focus.
    destroy: (): void => element.remove(),
    update: (partial: Partial<DialogOptions>): void => {
      current = { ...current, ...partial };
      setOverlayOptions(element, containers, current);
    },
  };
}

/**
 * Open a modal dialog. Options-first (§3); returns a {@link DialogHandle}:
 *
 * ```ts
 * const handle = dialog({
 *   heading: 'Rename project',
 *   body: input({ label: 'Name', value: project.name, onInput: setName }),
 *   actions: [
 *     { label: 'Cancel', variant: 'outline', onSelect: () => handle.destroy() },
 *     { label: 'Save', variant: 'primary', onSelect: save },
 *   ],
 *   onClose: () => discardDraft(),
 * });
 * ```
 *
 * No explicit `role` is rendered: a native `<dialog>` opened with `showModal()` already exposes the
 * implicit `dialog` role. Use {@link alertDialog} for the interrupting variant.
 */
export function dialog(options: DialogOptions): DialogHandle {
  return openDialog(options, false);
}

/**
 * Open a modal `role="alertdialog"`: a message that interrupts the user's workflow and requires a
 * response (WAI-ARIA APG). Identical to {@link dialog} except that the role is explicit and
 * `description` is required, so the message is always reachable via `aria-describedby`:
 *
 * ```ts
 * alertDialog({
 *   heading: 'Discard changes?',
 *   description: 'Your unsaved edits will be discarded.',
 *   actions: [
 *     { label: 'Keep editing', variant: 'outline', onSelect: close },
 *     { label: 'Discard', variant: 'primary', tone: 'destructive', onSelect: discard },
 *   ],
 *   onClose: close,
 * });
 * ```
 *
 * It is not forced to be `persistent`; see packages/ui/DESIGN.md for the argument.
 */
export function alertDialog(options: AlertDialogOptions): DialogHandle {
  return openDialog(options, true);
}
