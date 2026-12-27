// Shared by the tests of the elements that are declared with `declareElement()`.
import { render, type TemplateResult } from '@statebloom/view/view';

/** The end of this task, when every microtask and mutation observer has run. No clock is involved. */
export function taskEnd(): Promise<void> {
  const { promise, resolve } = Promise.withResolvers<void>();
  setTimeout(resolve, 0);
  return promise;
}

/** `template` in a new element of the page. */
export function renderInto(template: TemplateResult): HTMLElement {
  const host = document.createElement('div');
  document.body.append(host);
  render(template, host);
  return host;
}

/** The controls that still take their options through `configuration`, before they are defined. */
const CONFIGURED = new Set([
  'sb-avatar',
  'sb-combobox',
  'sb-command',
  'sb-date-picker',
  'sb-declarative-form',
  'sb-input-otp',
  'sb-overlay',
  'sb-slider',
  'sb-tabs',
]);

/** Set the options of `el`, also before its tag is defined. */
export function setOptions(el: HTMLElement, options: object): void {
  const configured = 'configuration' in el || CONFIGURED.has(el.localName);
  Object.assign(el, configured ? { configuration: options } : options);
}
