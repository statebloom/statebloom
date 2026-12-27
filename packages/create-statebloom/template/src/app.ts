// Mounts the scaffold demo components into index.html:
//   - `<sb-hello-counter>`: hello-counter.ts, a `defineView` click counter built on `signal`.
//   - `<sb-todo-view>`: a small `defineView` component (defined right here) around todo-store.ts's
//     `createLocalStore` round-trip. `createTodoStore()` has no visual component of its own. This
//     view's `state()` factory builds one per element, and its `template()` reads the store's
//     `title`/`done` `computed`s, so the round-trip is actually rendered, not just constructed and
//     discarded. Reading a `computed` inside a `defineView` template subscribes the render to it,
//     exactly like the counter's `count()` above, with no manual subscription wiring either way.
//   - `<sb-rename-title>`: rename-title.ts, the keyboard-and-focus example (focus entry and
//     return, Escape to cancel, `announce()` for the result), with its own accessibility test.
//
// Each component is a top-level `const X = defineView({ tag: ... })`, so importing its module
// registers it (the two imports below), `ElementOf<typeof X>` gives its element type, and
// `@statebloom/vite-hmr` makes the module its own hot-reload boundary. To add a component, create a
// module like hello-counter.ts and import it here; nothing else needs editing.
//
// src/app.test.ts checks that `<sb-todo-view>` renders the store. The docs site's Local-first data
// guide prints the code between the docgen-example markers.
import { defineView, html, installUnregisteredElementCheck, skipLink } from '@statebloom/view';
import './hello-counter';
import './rename-title';
import { createTodoStore } from './todo-store';

// The first tab stop on the page: "Skip to content" moves focus to `<main id="main-content">` in
// index.html, which carries `tabindex="-1"` so script can focus it. When you add a router, call
// `createRouteTransition` from `@statebloom/router` after each navigation so focus, the document
// title and a spoken announcement follow the route change; a change to the query string alone
// does not count as one.
document.body.prepend(skipLink({ href: '#main-content', label: 'Skip to content' }));

// docgen-example:start todo-view
export const TodoView = defineView({
  tag: 'sb-todo-view',
  state: () => createTodoStore(),
  template: ({ title, done }) => html`
    <p>${title()} — <strong>${done() ? 'done' : 'not done'}</strong></p>
  `,
});
// docgen-example:end todo-view

// `<sb-todo-view>` for TypeScript and the template diagnostics — the same declaration
// hello-counter.ts carries for its element, and for the same reason (see the comment there).
declare global {
  interface HTMLElementTagNameMap {
    'sb-todo-view': HTMLElement;
  }
}

// The app has mounted, so the message index.html keeps for a failed start goes. It stays when an
// element threw on the way here and public/load-failure.js is already showing it.
const failure = document.getElementById('app-failed');
if (failure?.hidden) failure.remove();

// Dev-only safety net: a component registers only when a module that calls `defineView` is imported,
// so forgetting that import (or a typo'd tag) renders as a silent empty box with no error. This
// installs a check that warns once in the console for any `sb-*` element in the DOM with no
// registered definition, so the mistake is discoverable. Dev-gated, so it tree-shakes out of your production build entirely.
if (import.meta.env.DEV) {
  installUnregisteredElementCheck();
}
