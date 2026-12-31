// The "hello world" component authored with `defineView` — a trivial click counter: one file, one
// `defineView` call, state and its handler colocated in the template. No custom-element class body, no
// `mount*` controller, no options setter.
//
// The `defineView` call sits at the top level of the module, so importing this file registers
// `<sb-hello-counter>`, and `@statebloom/vite-plugin` makes the module its own HMR boundary: an edit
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
