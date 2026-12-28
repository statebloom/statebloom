// The elements of the pages in `shadow.browser.test.ts`.
import { defineView, html } from './index.js';
import { shadowRoot } from './shadow.js';

declare global {
  interface Window {
    /** How many children each `<x-panel>` had when it ran its `state()`. */
    connectedWith: number[];
  }
}
window.connectedWith = [];

defineView({
  tag: 'x-panel',
  shadow: shadowRoot({
    styles: `h2 { color: rgb(1, 2, 3); margin-top: 7px }
      @media (forced-colors: active) { h2 { border-top: 1px dashed } }`,
  }),
  state: (_inputs, host) => {
    window.connectedWith.push(host.children.length);
    return {};
  },
  template: () =>
    html`<h2>Title</h2>
      <slot></slot>`,
});

defineView({
  tag: 'x-names',
  shadow: shadowRoot(),
  state: () => ({}),
  template: () => html`
    <input id="by-id" aria-labelledby="outside" />
    <input id="by-element" />
    <slot name="field"></slot>
  `,
});
