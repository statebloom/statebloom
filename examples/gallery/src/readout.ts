import { html } from '@statebloom/view';
import { live } from './live.js';

/**
 * A "Label: value" line that follows the signals `read` touches. Demos put it next to a control
 * to show the state the control reports.
 */
export function readout(label: string, read: () => string): HTMLElement {
  return live(() => html`<p>${label}: <code>${read()}</code></p>`);
}
