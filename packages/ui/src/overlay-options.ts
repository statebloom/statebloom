// The `<sb-overlay>` that `dialog()`, `alertDialog()` and `drawer()` open, and its handle. Internal: not
// re-exported from the package barrel.
import { nothing, render, tag as resolveTag } from '@statebloom/view';
import { defineOverlay, type OverlayElement } from '@statebloom/view/overlays';
import { dialogBody, dialogFooter, type DialogOptions } from './dialog.js';

/**
 * A `display: contents` container for the body or the footer. An update renders into it again, so lit diffs
 * in place and a half-typed field keeps its node, value and focus.
 */
function container(): HTMLElement {
  const element = document.createElement('div');
  element.style.display = 'contents';
  return element;
}

/**
 * Open an overlay with the content of `options`. `configure` writes what only one kind of overlay has, now
 * and at each update.
 */
export function openOverlay<O extends DialogOptions>(
  options: O,
  configure: (element: OverlayElement, options: O) => void
) {
  const tag = options.tag ?? resolveTag('overlay');
  // Caller-invoked (never a module-load side effect), guarded and idempotent; see dialog.ts.
  defineOverlay(tag);

  let current = options;
  let destroyed = false;
  const element = document.createElement(tag) as OverlayElement;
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
  element.addEventListener('overlay-close', (event) => {
    // One from an overlay in the body bubbles through this one.
    if (event.target === element) current.onClose();
  });
  // It opens as it enters the document.
  element.open = true;
  document.body.append(element);

  const handle = {
    destroy: (): void => {
      if (destroyed) return;
      destroyed = true;
      // An overlay that leaves the document closes and restores focus.
      element.remove();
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
