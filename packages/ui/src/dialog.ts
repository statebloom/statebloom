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
//   3. The body: an optional muted `message`, arbitrary `body`, and a right-aligned `actions` footer
//      built from `button()`.
//
// Rules:
//   - {@link DialogAction.label} is required with no default: action labels are call-site copy.
//     The overlay's message provider is not extended for them.
//   - `alertDialog()` does not force `dismissable: false`; `dismissable` defaults to `true` for both.
//     It differs from `dialog()` only by its role and a required `description`.
//   - Tag ownership: nothing registers at module load. `dialog()` takes `options.tag` (default
//     `OVERLAY_DEFAULT_TAG`) and calls the guarded, idempotent `defineOverlay(tag)`. A host that
//     bound `OverlayElement` to its own tag must pass that tag.
//   - No tone axis, no `h-*` on a text-bearing node, no `aria-live`: announcements go through the
//     shared `announcer.ts`.
import {
  html,
  nothing,
  render,
  tag as resolveTag,
  type TemplateResult,
} from '@statebloom/view/view';
import {
  defineOverlay,
  type OverlayConfiguration,
  type OverlayElement,
  type OverlaySize,
} from '@statebloom/view/overlays';
import type { OverlayMessages } from '@statebloom/view/messages';
import { button, type ButtonEventHandlers, type ButtonOptions } from './button.js';
import { cn } from './cn.js';
import { overlayFocusConfiguration } from './overlay-focus.js';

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
  /** Visible content: a string, or any lit-renderable value (e.g. an icon plus a label). */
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
   * that cannot decide it; `OverlayConfiguration.onClose`'s docstring in `@statebloom/view/overlays`
   * gives the same reasoning for keeping that caller convention a caller convention.
   */
  readonly onSelect: () => void | Promise<void>;
}

/** Options for `dialog()`. */
export interface DialogOptions {
  /** Footer actions, laid out `justify-end`. Omit (or pass an empty array) for no footer at all. */
  readonly actions?: readonly DialogAction[];
  /** Arbitrary content between the message and the actions. Any lit-renderable value. */
  readonly body?: unknown;
  /**
   * Escape-hatch extra classes on the body stack: **the override contract** (§3). Merged last
   * through `cn`. Once `@statebloom/ui/merge` is loaded, a conflicting consumer utility
   * deterministically beats the primitive's own default (e.g. `class: 'space-y-3'` replaces the
   * built-in `space-y-6`).
   */
  readonly class?: string;
  /**
   * The dialog's accessible description, rendered as the overlay's own subtitle under the title and
   * wired as `aria-describedby`. Distinct from {@link DialogOptions.message}, which is body copy.
   */
  readonly description?: string;
  /**
   * When false, backdrop clicks do not close the dialog and Escape is prevented while the browser
   * allows it. Default true. After repeated Escape presses the browser closes a modal dialog itself;
   * that forced close is treated as a close and reported through {@link DialogOptions.onClose}.
   */
  readonly dismissable?: boolean;
  /**
   * Where focus goes when the dialog closes (or is destroyed) and the element focused before it
   * opened has left the document or cannot take focus, for example a "Delete" confirmation opened
   * from the row it deletes. Called at that moment, so it can return an element that exists only
   * after the change. Without it, or when it returns nothing focusable, focus goes to the page's
   * `<main>` landmark. Passed to `OverlayConfiguration.fallbackFocus`.
   */
  readonly fallbackFocus?: () => HTMLElement | null | undefined;
  /**
   * The element to focus when the dialog opens: the element itself (one you put in `body`), or the
   * `id` of one in the dialog, which is how to name a footer action (give the action an `id`). Use
   * it to start an alert dialog on its safe action when the destructive one comes first. Without it,
   * or when no element in the dialog has that id, focus goes to an element in `body` with the
   * `autofocus` attribute, else to the first Tab stop in the body, else to the close button.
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
   * browser-forced close of a `dismissable: false` dialog), backdrop, or a native close such as a
   * `<form method="dialog">` submission. Not called by {@link DialogHandle.destroy}.
   *
   * **The caller must call the returned {@link DialogHandle}'s `destroy()` from inside this
   * callback**: dismissal only closes the inner `<dialog>`; it never removes the overlay element or
   * its subscriptions. See `OverlayConfiguration.onClose` in `@statebloom/view/overlays` for the full
   * reasoning, including why this is a caller convention rather than automatic.
   */
  readonly onClose: () => void;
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
  /** Accessible title; wired as the dialog's `aria-labelledby`. */
  readonly title: string;
}

/**
 * {@link DialogOptions} with `description` promoted to required: the type-level half of APG's
 * "an alertdialog's message is referenced by `aria-describedby`" expectation.
 */
export interface AlertDialogOptions extends Omit<DialogOptions, 'description'> {
  readonly description: string;
}

/**
 * Imperative handle over an open dialog. Its own type rather than a reuse of an application's
 * `OverlayHandle` (which this package cannot import), but structurally compatible with one whose
 * `update` takes `Partial<OverlayConfiguration>`, so an application helper may declare
 * `OverlayHandle` as its return type and hand this back unchanged. `update` applies only the fields
 * {@link DialogOptions} has; configuration-only fields such as `content` or `role` are ignored.
 */
export interface DialogHandle {
  /** Close the dialog, restore focus, and remove the element. Does not fire `onClose`. Idempotent. */
  destroy: () => void;
  /** Merge new options and re-render in place (does not reopen an already-open dialog). */
  update: (partial: Partial<DialogOptions>) => void;
}

// `space-y-6` between the message, the body, and the actions row; `flex justify-end gap-3` for the
// footer. No `flex-wrap` on the actions row: it would only matter in the overflow case, and it would
// change the rendered layout consumers rely on.
const dialogBodyClass = 'space-y-6';
const dialogActionsClass = 'flex justify-end gap-3';
const dialogMessageClass = 'text-sm text-text-muted';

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

/** The dialog's content region, exported for a consumer that wants the same body shape inside an
 * overlay it opened itself. */
export function dialogBody(options: DialogOptions): TemplateResult {
  const { actions, body, class: extra, message } = options;
  return html`<div class=${cn(dialogBodyClass, extra)}>
    ${message ? html`<p class=${dialogMessageClass} data-dialog-message>${message}</p>` : nothing}
    ${body ?? nothing}
    ${
      actions && actions.length > 0
        ? html`<div class=${dialogActionsClass} data-dialog-actions>
            ${actions.map(dialogActionButton)}
          </div>`
        : nothing
    }
  </div>`;
}

// `OverlayConfiguration.content` is a `Node`, not a `TemplateResult`; the overlay never renders a
// framework island into it. The body is rendered into one persistent `display: contents` container
// per open dialog: `update()` re-renders into the same container so lit diffs in place and a
// half-typed field keeps its node, value and focus. (A fresh fragment per call would re-instantiate
// the whole template, destroying the user's in-progress input.)
function createOverlayContentContainer(): HTMLElement {
  const container = document.createElement('div');
  container.style.display = 'contents';
  return container;
}

function dialogContent(options: DialogOptions, container: HTMLElement): HTMLElement {
  render(dialogBody(options), container);
  return container;
}

// Conditional spreads (rather than `description: options.description`) because `exactOptionalPropertyTypes`
// distinguishes an absent optional field from one explicitly set to `undefined`, and
// `OverlayConfiguration`'s optional fields are declared `?: T`, not `?: T | undefined`. Absent must
// stay absent so the element's own defaults (`dismissable` true, `size` md, no `role` attribute)
// apply.
function toOverlayConfiguration(
  options: DialogOptions,
  role: 'alertdialog' | undefined,
  container: HTMLElement
): OverlayConfiguration {
  const content = dialogContent(options, container);
  return {
    content,
    onClose: options.onClose,
    title: options.title,
    ...(options.description === undefined ? {} : { description: options.description }),
    ...(options.dismissable === undefined ? {} : { dismissable: options.dismissable }),
    ...overlayFocusConfiguration(options, content),
    ...(role === undefined ? {} : { role }),
    ...(options.size === undefined ? {} : { size: options.size }),
    ...(options.testId === undefined ? {} : { testId: options.testId }),
  };
}

function openDialog(options: DialogOptions, role: 'alertdialog' | undefined): DialogHandle {
  const tag = options.tag ?? resolveTag('overlay');
  // Caller-invoked (never a module-load side effect), guarded and idempotent; see the file header.
  defineOverlay(tag);

  let current = options;
  const container = createOverlayContentContainer();
  const element = document.createElement(tag) as OverlayElement;
  document.body.append(element);
  element.messages = current.messages;
  element.configuration = toOverlayConfiguration(current, role, container);

  let destroyed = false;
  return {
    destroy: (): void => {
      if (destroyed) {
        return;
      }
      destroyed = true;
      element.dispose();
      element.remove();
    },
    update: (partial: Partial<DialogOptions>): void => {
      if (destroyed) {
        return;
      }
      current = { ...current, ...partial };
      element.messages = current.messages;
      element.configuration = toOverlayConfiguration(current, role, container);
    },
  };
}

/**
 * Open a modal dialog. Options-first (§3); returns a {@link DialogHandle}:
 *
 * ```ts
 * const handle = dialog({
 *   title: 'Rename project',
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
  return openDialog(options, undefined);
}

/**
 * Open a modal `role="alertdialog"`: a message that interrupts the user's workflow and requires a
 * response (WAI-ARIA APG). Identical to {@link dialog} except that the role is explicit and
 * `description` is required, so the message is always reachable via `aria-describedby`:
 *
 * ```ts
 * alertDialog({
 *   title: 'Discard changes?',
 *   description: 'Your unsaved edits will be discarded.',
 *   actions: [
 *     { label: 'Keep editing', variant: 'outline', onSelect: close },
 *     { label: 'Discard', variant: 'primary', tone: 'destructive', onSelect: discard },
 *   ],
 *   onClose: close,
 * });
 * ```
 *
 * It is not forced to `dismissable: false`; see packages/ui/DESIGN.md for the argument.
 */
export function alertDialog(options: AlertDialogOptions): DialogHandle {
  return openDialog(options, 'alertdialog');
}
