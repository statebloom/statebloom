// Dialog primitive: `openDialog(options) => DialogHandle` and its interrupting sibling
// `openAlertDialog(options)`, both composed on `@statebloom/view`'s `DialogElement`. Design reasoning:
// packages/ui/DESIGN.md, "dialog.ts".
//
// Pattern: WAI-ARIA APG "Dialog (Modal)" (https://www.w3.org/WAI/ARIA/apg/patterns/dialog-modal/)
// and "Alert and Message Dialogs" (https://www.w3.org/WAI/ARIA/apg/patterns/alertdialog/).
//
// `DialogElement` owns the modal contract: the native `<dialog>` + `showModal()`, the focus trap and
// restore, Escape, the backdrop hit-test, labelling, and small-viewport containment. This module adds
// only:
//   1. The imperative open/update/dispose seam ({@link DialogHandle}), tag-agnostic.
//   2. The role: `openDialog()` sets no `role`; `openAlertDialog()` sets `role="alertdialog"`.
//   3. The body, an optional muted `message` and arbitrary `body`, and the footer under it, the
//      right-aligned `actions` built from `button()`. The footer does not scroll with the body.
//
// Rules:
//   - {@link DialogAction.label} is required with no default: action labels are call-site copy.
//     The overlay's message provider is not extended for them.
//   - `openAlertDialog()` does not force `persistent`, which is false by default for both. It differs
//     from `openDialog()` only by its role and a required `description`.
//   - Tag ownership: nothing registers at module load. `openDialog()` takes `options.tag` (default
//     `DIALOG_DEFAULT_TAG`) and calls the guarded, idempotent `defineDialog(tag)`. A host that
//     bound `DialogElement` to its own tag must pass that tag.
//   - No tone axis, no `h-*` on a text-bearing node, no `aria-live`: announcements go through the
//     shared `announcer.ts`.
import type { DialogSize } from '@statebloom/view/overlays';
import type { DialogMessages } from '@statebloom/view/messages';
import type { ButtonEventHandlers, ButtonOptions } from './button.js';
import { openOverlay } from './overlay-options.js';

export { dialogBody, dialogFooter } from './overlay-options.js';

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

/** Options for `openDialog()`. */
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
   * Where focus goes when the dialog closes (or is disposed) and the element focused before it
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
   * it to start an alert dialog on its safe action when the deleting one comes first. Without it,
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
   * for that (and `openAlertDialog()` requires it).
   */
  readonly message?: string;
  /** Overrides the built-in text: the name of the close button. */
  readonly messages?: Partial<DialogMessages>;
  /**
   * Called once after the dialog closes by any route: close control, Escape (including a
   * browser-forced close of a `persistent` dialog), backdrop, or a native close such as a
   * `<form method="dialog">` submission. Not called by {@link DialogHandle.dispose}.
   *
   * **The caller must call the returned {@link DialogHandle}'s `dispose()` from inside this
   * callback**: a close by the user hides the dialog and never removes the overlay element, so that
   * a page can open its own `<sb-dialog>` again.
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
   * token `--sb-dialog-padding`.
   */
  readonly rootClass?: string;
  /** Width preset, passed straight through to the overlay. Default `md`. */
  readonly size?: DialogSize;
  /**
   * Tag to create and (idempotently) register the overlay element under. Default
   * `DIALOG_DEFAULT_TAG` (`sb-dialog`).
   *
   * **A host that has already bound `DialogElement` to its own tag must pass that tag.** This is a
   * constraint imposed by the platform itself: `CustomElementRegistry`
   * rejects registering one constructor under a second name with `NotSupportedError`, and
   * `defineElement`'s idempotency guard only covers the reverse case (same name, same constructor).
   * So leaving this at its default on a page that already registered `sb-dialog` would throw on the
   * first `openDialog()` call.
   */
  readonly tag?: `${string}-${string}`;
  /** `data-testid` placed on the `<dialog>`, the E2E/unit selection hook. */
  readonly testId?: string; // parse-once-exempt: a test id (data-testid)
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
  /** Close the dialog and restore focus, before the call returns. The element leaves the document once it
   * has faded out, and takes no input until then. Does not fire `onClose`. Idempotent. */
  dispose: () => void;
  /** Merge new options and show them at the end of the current task. Does nothing after `dispose()`. */
  update: (partial: Partial<DialogOptions>) => void;
}

function openModal(options: DialogOptions, alert: boolean): DialogHandle {
  return openOverlay(options, (element) => {
    element.alert = alert;
  }).handle;
}

/**
 * Open a modal dialog. Options-first (§3); returns a {@link DialogHandle}:
 *
 * ```ts
 * const handle = openDialog({
 *   heading: 'Rename project',
 *   body: input({ label: 'Name', value: project.name, onInput: setName }),
 *   actions: [
 *     { label: 'Cancel', variant: 'outline', onSelect: () => handle.dispose() },
 *     { label: 'Save', variant: 'primary', onSelect: save },
 *   ],
 *   onClose: () => discardDraft(),
 * });
 * ```
 *
 * No explicit `role` is rendered: a native `<dialog>` opened with `showModal()` already exposes the
 * implicit `dialog` role. Use {@link openAlertDialog} for the interrupting variant.
 */
export function openDialog(options: DialogOptions): DialogHandle {
  return openModal(options, false);
}

/**
 * Open a modal `role="alertdialog"`: a message that interrupts the user's workflow and requires a
 * response (WAI-ARIA APG). Identical to {@link openDialog} except that the role is explicit and
 * `description` is required, so the message is always reachable via `aria-describedby`:
 *
 * ```ts
 * openAlertDialog({
 *   heading: 'Discard changes?',
 *   description: 'Your unsaved edits will be discarded.',
 *   actions: [
 *     { label: 'Keep editing', variant: 'outline', onSelect: close },
 *     { label: 'Discard', variant: 'primary', tone: 'danger', onSelect: discard },
 *   ],
 *   onClose: close,
 * });
 * ```
 *
 * It is not forced to be `persistent`; see packages/ui/DESIGN.md for the argument.
 */
export function openAlertDialog(options: AlertDialogOptions): DialogHandle {
  return openModal(options, true);
}
