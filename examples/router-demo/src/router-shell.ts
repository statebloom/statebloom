// The router loop of a page, on top of router-demo.ts's route table: match each location, publish
// the match into `currentMatch`, render the route's view into `<main>`, then move focus to the new
// heading, announce the page and set `document.title` with `createRouteTransition`. It takes any
// navigator: router-shell.test.ts drives it with `createMemoryNavigator`, and a page passes
// `createHistoryNavigator()`.
//
// The docs site's Routing guide prints the code between the docgen-example markers.
import {
  createRouteTransition,
  currentMatch,
  shouldHandleLinkClick,
  type RouterNavigator,
} from '@statebloom/router';
import { defineView, html, render, type TemplateResult } from '@statebloom/view';
import { resolve } from './router-demo.js';

// docgen-example:start thing-page
/** The detail page. Its template reads `currentMatch`, so it re-renders when `:thingId` changes. */
export const ThingPage = defineView({
  tag: 'sb-thing-page',
  state: () => ({ match: currentMatch }),
  template: ({ match }) => html`<h1>Thing ${match().params.thingId}</h1>`,
});
// docgen-example:end thing-page

// docgen-example:start router-loop
/** What a route shows: its view, and the page name for the title and the announcement. */
function pageFor(pattern: string | undefined): { title: string; view: TemplateResult } {
  switch (pattern) {
    case '/':
      return {
        title: 'Home',
        view: html`<h1>Home</h1>
          <a href="/things/42">Thing 42</a>`,
      };
    case '/things/:thingId':
      return {
        title: `Thing ${currentMatch.peek().params.thingId}`,
        view: html`<sb-thing-page></sb-thing-page>`,
      };
    default:
      return {
        title: 'Not found',
        view: html`<h1>Not found</h1>
          <a href="/">Home</a>`,
      };
  }
}

/** Show the current location in `main`, then each navigation. Returns a function that stops it. */
export function startRouter(navigator: RouterNavigator, main: HTMLElement): () => void {
  const transition = createRouteTransition({ getContainer: () => main });

  function show(): void {
    const location = navigator.getLocation();
    const page = pageFor(resolve(location.pathname)?.at(-1)?.route.path);
    render(page.view, main);
    // The new view is in the DOM: focus its <h1>, set the title, and announce the page name unless
    // the focused heading already says it.
    transition.apply(location, { title: `${page.title} · Router demo`, announcement: page.title });
  }

  // A click on a same-origin link navigates in the app instead of loading a new document.
  function onClick(event: MouseEvent): void {
    const target = event.target as Node | null;
    const link = target?.nodeType === Node.ELEMENT_NODE ? (target as Element).closest('a') : null;
    if (link === null) return;
    const sameOrigin = link.origin === window.location.origin;
    const opts = { download: link.hasAttribute('download'), sameOrigin, target: link.target };
    if (!shouldHandleLinkClick(event, opts)) return;
    event.preventDefault();
    navigator.navigate(`${link.pathname}${link.search}${link.hash}`);
  }

  show();
  const unsubscribe = navigator.subscribe(show);
  main.addEventListener('click', onClick);
  return () => {
    unsubscribe();
    main.removeEventListener('click', onClick);
  };
}
// docgen-example:end router-loop
