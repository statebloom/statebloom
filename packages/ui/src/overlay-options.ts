// The `<sb-dialog>` that `openDialog()`, `openAlertDialog()` and `openDrawer()` open, its handle, and the body and
// footer of its content. Internal: `dialog.ts` re-exports `dialogBody` and `dialogFooter`.
import {
  html,
  keyedRepeat,
  nothing,
  render,
  tag as resolveTag,
  type TemplateResult,
} from '@statebloom/view';
import { defineDialog, type DialogElement } from '@statebloom/view/overlays';
import { button } from './button.js';
import { cn } from './cn.js';
import type { DialogAction, DialogOptions } from './dialog.js';

// `space-y-6` between the message and the body. The actions wrap, since the footer does not scroll
// sideways.
const dialogBodyClass = 'sb:space-y-6';
const dialogActionsClass = 'sb:flex sb:flex-wrap sb:justify-end sb:gap-3';
// `last:`, so that the spacing of the body stack still holds under a message that something follows.
const dialogMessageClass = 'sb:text-sm sb:text-text-muted sb:last:my-0';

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

/** The message and body of a dialog, exported (by `dialog.ts`) for a consumer that wants the same shape in the `body` of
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

/**
 * A `display: contents` container for the body or the footer. An update renders into it again, so lit diffs
 * in place and a half-typed field keeps its node, value and focus.
 */
function container(): HTMLElement {
  const element = document.createElement('div');
  element.style.display = 'contents';
  return element;
}

/** The disposed overlays that are still fading out. */
const leaving = new Set<DialogElement>();

/** Take `element` out of the document once the exit its dialog plays has ended; at once when it plays none. */
function removeAfterExit(element: DialogElement): void {
  // No `getAnimations` in jsdom.
  const exit = element.querySelector('dialog')?.getAnimations?.() ?? [];
  if (exit.length === 0) {
    element.remove();
    return;
  }
  leaving.add(element);
  void Promise.allSettled(exit.map(({ finished }) => finished)).then(() => {
    leaving.delete(element);
    element.remove();
  });
}

/**
 * Open an overlay with the content of `options`. `configure` writes what only one kind of overlay has, now
 * and at each update.
 */
export function openOverlay<O extends DialogOptions>(
  options: O,
  configure: (element: DialogElement, options: O) => void
) {
  const tag = options.tag ?? resolveTag('dialog');
  // Caller-invoked (never a module-load side effect), guarded and idempotent; see dialog.ts.
  defineDialog(tag);

  let current = options;
  let destroyed = false;
  const element = document.createElement(tag) as DialogElement;
  const body = container();
  const footer = container();
  /** Render the content and write the options, which the element shows with its next render. */
  const show = () => {
    const actions = dialogFooter(current);
    const parts = [render(dialogBody(current), body), render(actions ?? nothing, footer)];
    const { initialFocus } = current;
    element.body = body;
    element.footer = actions && footer;
    element.description = current.description;
    element.fallbackFocus = current.fallbackFocus;
    element.heading = current.heading;
    // An id names what the caller has no reference to: a footer action is rendered here. One that matches
    // nothing leaves the overlay to its own order.
    if (typeof initialFocus === 'string') {
      const byId = `[id=${JSON.stringify(initialFocus)}]`;
      element.initialFocus =
        body.querySelector<HTMLElement>(byId) ??
        footer.querySelector<HTMLElement>(byId) ??
        undefined;
    } else {
      element.initialFocus = initialFocus;
    }
    element.messages = current.messages;
    element.persistent = current.persistent ?? false;
    element.rootClass = current.rootClass;
    element.size = current.size ?? 'md';
    element.testId = current.testId;
    configure(element, current);
    return parts;
  };
  const parts = show();
  element.addEventListener('dialog-close', (event) => {
    // One from an overlay in the body bubbles through this one.
    if (event.target === element) current.onClose();
  });
  // It opens as it enters the document.
  element.open = true;
  document.body.append(element);
  // The new content may have the ids of the old: the same dialog, opened again at once.
  for (const old of leaving) old.remove();
  leaving.clear();

  const handle = {
    dispose: (): void => {
      if (destroyed) return;
      destroyed = true;
      // Closes and restores focus, in this call.
      element.open = false;
      removeAfterExit(element);
      // The containers are roots of their own: nothing else tells the directives in them.
      for (const part of parts) part.setConnected(false);
    },
    update: (partial: Partial<O>): void => {
      if (destroyed) return;
      current = { ...current, ...partial };
      show();
    },
  };
  return { element, handle };
}
