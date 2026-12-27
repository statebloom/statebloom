// What `dialog()`, `alertDialog()` and `drawer()` write on their `<sb-overlay>`. Internal: not re-exported
// from the package barrel.
import { render, type TemplateResult } from '@statebloom/view/view';
import type { OverlayElement } from '@statebloom/view/overlays';
import type { DialogOptions } from './dialog.js';

/**
 * Where the body is rendered: one `display: contents` container per open dialog. An update renders into
 * it again, so lit diffs in place and a half-typed field keeps its node, value and focus.
 */
export function createOverlayBody(): HTMLElement {
  const container = document.createElement('div');
  container.style.display = 'contents';
  return container;
}

/** Render `content` into `body` and write `options` on `element`, which shows them with its next render. */
export function setOverlayOptions(
  element: OverlayElement,
  body: HTMLElement,
  content: TemplateResult,
  options: DialogOptions
): void {
  render(content, body);
  const { initialFocus } = options;
  element.body = body;
  element.description = options.description;
  element.fallbackFocus = options.fallbackFocus;
  element.heading = options.heading;
  // An id names what the caller has no reference to: a footer action is rendered here. One that matches
  // nothing leaves the overlay to its own order.
  element.initialFocus =
    typeof initialFocus === 'string'
      ? (body.querySelector<HTMLElement>(`[id=${JSON.stringify(initialFocus)}]`) ?? undefined)
      : initialFocus;
  element.messages = options.messages;
  element.persistent = options.persistent ?? false;
  element.size = options.size ?? 'md';
  element.testId = options.testId;
}
