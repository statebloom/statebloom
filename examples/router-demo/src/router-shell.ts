// The routes of a page on top of router-demo.ts's table: what each one mounts into `<main>` and what
// its page is called. `startRouter` of @statebloom/router runs the loop. It takes any navigator:
// router-shell.test.ts drives it with `createMemoryNavigator`, and a page passes
// `createHistoryNavigator()`.
//
// The docs site's Routing guide prints the code between the docgen-example markers.
import { currentMatch, startRouter, type RouterNavigator } from '@statebloom/router';
import { defineView, html, nothing, render, type TemplateResult } from '@statebloom/view';
import { demoRoutes } from './router-demo.js';

// docgen-example:start thing-page
/** The detail page. Its template reads `currentMatch`, so it re-renders when `:thingId` changes. */
export const ThingPage = defineView({
  tag: 'sb-thing-page',
  state: () => ({ match: currentMatch }),
  template: ({ match }) => html`<h1>Thing ${match().params.thingId}</h1>`,
});
// docgen-example:end thing-page

// docgen-example:start router-call
/** A route's `mount`: render the view, and take it out again when the route is left. */
const show =
  (view: () => TemplateResult) =>
  (container: HTMLElement): (() => void) => {
    render(view(), container);
    return () => render(nothing, container);
  };

const VIEWS: Record<string, () => TemplateResult> = {
  '/': () =>
    html`<h1>Home</h1>
      <a href="/things/42">Thing 42</a>`,
  '/things/:thingId': () => html`<sb-thing-page></sb-thing-page>`,
  '*': () =>
    html`<h1>Not found</h1>
      <a href="/">Home</a>`,
};

const routes = demoRoutes.map((route) => ({ ...route, mount: show(VIEWS[route.path]!) }));

/** Show the current location in `main`, then each navigation. Returns a function that stops it. */
export function startShell(navigator: RouterNavigator, main: HTMLElement): () => void {
  return startRouter({
    navigator,
    routes,
    container: main,
    title: (match) => {
      const names: Record<string, string> = {
        '/': 'Home',
        '/things/:thingId': `Thing ${currentMatch.peek().params.thingId}`,
      };
      const name = names[match?.route.path ?? ''] ?? 'Not found';
      return { title: `${name} · Router demo`, announcement: name };
    },
  });
}
// docgen-example:end router-call
