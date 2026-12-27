// The script of no-build.html. It imports the bundled copy of `@statebloom/view` next to it.
import { defineView, html, signal } from './vendor/statebloom-view.js';

defineView({
  tag: 'sb-hello-counter',
  state: () => ({ count: signal(0) }),
  template: ({ count }) => html`
    <button type="button" @click=${() => count.set(count() + 1)}>count is ${count()}</button>
  `,
});
