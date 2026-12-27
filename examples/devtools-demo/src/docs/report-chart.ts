// The module the "Async resources" page's lazy-loading sample (./forms-and-data.ts, region `lazy`)
// imports on demand: a stand-in for a heavy component kept out of the first bundle.
import { defineView, html } from '@statebloom/view';

/** Register `<docs-report-chart>` and return its class. */
export function defineReportChart(): CustomElementConstructor {
  return defineView({
    tag: 'docs-report-chart',
    state: () => ({}),
    template: () => html`<figure><figcaption>Monthly report</figcaption></figure>`,
  });
}

declare global {
  interface HTMLElementTagNameMap {
    'docs-report-chart': HTMLElement;
  }
}
