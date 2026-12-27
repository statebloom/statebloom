// The "hello world" component authored with `defineView` — a trivial click counter: one file, one
// `defineView` call, state and its handler colocated in the template. No custom-element class body, no
// `mount*` controller, no options setter.
//
// The `defineView` call sits at the top level of the module, so importing this file registers
// `<sb-hello-counter>`, and `@statebloom/vite-hmr` makes the module its own HMR boundary: an edit
// re-runs the call, which hot-swaps the template in place. Keep `defineView` at top level in your own
// components for the same reason; a call inside a function gets no automatic hot reload.
import { defineView, html, signal } from '@statebloom/view';

/** Tag the demo counter registers under (StateBloom's default `sb-*` prefix). */
export const HELLO_COUNTER_TAG = 'sb-hello-counter';

/** The demonstration counter's generated class. Importing this module registers it once under
 *  `HELLO_COUNTER_TAG`; `ElementOf<typeof HelloCounter>` is its element type. */
export const HelloCounter = defineView({
  tag: HELLO_COUNTER_TAG,
  state: () => ({ count: signal(0) }),
  template: ({ count }) => html`
    <button type="button" @click=${() => count.set(count() + 1)}>count is ${count()}</button>
  `,
});

// Tells TypeScript and the template diagnostics (`npm run lint`, and your editor) that
// `<sb-hello-counter>` exists. Without it, a template that renders `<sb-hello-counter>` is flagged
// as an unknown tag, because the element is created by a `defineView` call rather than a class the
// tooling can see. Keep it next to the `defineView` call it describes: a template using the tag must then
// import this module, which is the same module that registers it.
//
// This element has no `props`, `properties` or events, so plain `HTMLElement` is its whole surface;
// an element with inputs or events maps to an interface that extends `ElementOf<typeof HelloCounter>`,
// as README.md ("Editor setup and template diagnostics") shows.
declare global {
  interface HTMLElementTagNameMap {
    'sb-hello-counter': HTMLElement;
  }
}
