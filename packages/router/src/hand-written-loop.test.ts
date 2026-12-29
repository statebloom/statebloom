// @vitest-environment happy-dom
// A router loop written by hand from this package's parts, for a host that needs more than
// `startRouter` does. The docs site's Routing guide prints the code between the docgen-example
// markers as its advanced path, and the test below runs it.
import { html, render, type TemplateResult } from '@statebloom/view';
import { teardownAnnouncer } from '@statebloom/view/announcer';
import { afterEach, expect, it } from 'vitest';
import { currentMatch, setCurrentMatch } from './current-match.js';
import { shouldHandleLinkClick } from './intercept.js';
import { matchRoutes } from './match.js';
import { createMemoryNavigator, type RouterNavigator } from './navigator.js';
import { createRouteTransition } from './transition.js';

const routes = [{ path: '/' }, { path: '/things/:thingId' }, { path: '*' }];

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
export function runRouter(navigator: RouterNavigator, main: HTMLElement): () => void {
  const transition = createRouteTransition({ getContainer: () => main });

  function show(): void {
    const location = navigator.getLocation();
    const leaf = matchRoutes(routes, location.pathname)?.at(-1);
    if (leaf) setCurrentMatch(leaf.params, leaf.pathnameBase);
    const page = pageFor(leaf?.route.path);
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

afterEach(() => {
  document.body.replaceChildren();
  teardownAnnouncer();
});

it('renders each navigation, moves focus to the heading, and stops', () => {
  const navigator = createMemoryNavigator(['/']);
  const main = document.createElement('main');
  document.body.append(main);
  const stop = runRouter(navigator, main);
  main.querySelector('a')!.click();
  expect(navigator.getLocation().pathname).toBe('/things/42');
  expect(document.title).toBe('Thing 42 · Router demo');
  navigator.navigate('/nowhere');
  expect(document.activeElement?.textContent).toBe('Not found');
  stop();
  navigator.navigate('/');
  expect(main.querySelector('h1')?.textContent).toBe('Not found');
});
