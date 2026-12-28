// What `dialog()`, `alertDialog()` and `drawer()` write on their `<sb-overlay>`. Internal: not re-exported
// from the package barrel.
import { nothing, render } from '@statebloom/view';
import type { OverlayElement } from '@statebloom/view/overlays';
import { dialogBody, dialogFooter, type DialogOptions } from './dialog.js';

/** Where the body and the footer of one open dialog are rendered. */
export interface OverlayContainers {
  readonly body: HTMLElement;
  readonly footer: HTMLElement;
}

/**
 * One `display: contents` container each for the body and the footer. An update renders into them
 * again, so lit diffs in place and a half-typed field keeps its node, value and focus.
 */
export function createOverlayContainers(): OverlayContainers {
  const container = (): HTMLElement => {
    const element = document.createElement('div');
    element.style.display = 'contents';
    return element;
  };
  return { body: container(), footer: container() };
}

/** Render the content of `options` into `containers` and write `options` on `element`, which shows them
 * with its next render. */
export function setOverlayOptions(
  element: OverlayElement,
  { body, footer }: OverlayContainers,
  options: DialogOptions
): void {
  render(dialogBody(options), body);
  const actions = dialogFooter(options);
  render(actions ?? nothing, footer);
  const { initialFocus } = options;
  element.body = body;
  element.footer = actions === undefined ? undefined : footer;
  element.description = options.description;
  element.fallbackFocus = options.fallbackFocus;
  element.heading = options.heading;
  // An id names what the caller has no reference to: a footer action is rendered here. One that matches
  // nothing leaves the overlay to its own order.
  if (typeof initialFocus === 'string') {
    const byId = `[id=${JSON.stringify(initialFocus)}]`;
    element.initialFocus =
      body.querySelector<HTMLElement>(byId) ?? footer.querySelector<HTMLElement>(byId) ?? undefined;
  } else {
    element.initialFocus = initialFocus;
  }
  element.messages = options.messages;
  element.persistent = options.persistent ?? false;
  element.rootClass = options.rootClass;
  element.size = options.size ?? 'md';
  element.testId = options.testId;
}
