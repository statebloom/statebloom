// The pages of the app and the loop that shows the one the address names. After each navigation
// `createRouteTransition` moves focus to the heading of the new page, which a screen reader then reads,
// and sets the title. To add a page, add its path here and a link to it in index.html.
import {
  createRouteTransition,
  matchRoutes,
  shouldHandleLinkClick,
  type RouterNavigator,
} from '@statebloom/router';
import { html, render, type TemplateResult } from '@statebloom/view';
import './summary-page';
import './tasks-page';

const ROUTES = [{ path: '/' }, { path: '/summary' }];

function pageFor(pathname: string): { title: string; view: TemplateResult } {
  switch (matchRoutes(ROUTES, pathname)?.at(-1)?.route.path) {
    case '/':
      return { title: 'Tasks', view: html`<sb-tasks-page></sb-tasks-page>` };
    case '/summary':
      return { title: 'Summary', view: html`<sb-summary-page></sb-summary-page>` };
    default:
      return {
        title: 'Page not found',
        view: html`<div class="sb-stack">
          <h1 class="sb-heading" data-size="lg">Page not found</h1>
          <p class="sb-text"><a href="/">Go to the tasks</a></p>
        </div>`,
      };
  }
}

/** Shows the page of the current address in `outlet`, then the page of each navigation. */
export function startRouter(navigator: RouterNavigator, outlet: HTMLElement): void {
  const transition = createRouteTransition({ getContainer: () => outlet });

  function show(): void {
    const location = navigator.getLocation();
    const { title, view } = pageFor(location.pathname);
    render(view, outlet);
    for (const link of document.querySelectorAll<HTMLAnchorElement>('header nav a')) {
      if (link.pathname === location.pathname) link.setAttribute('aria-current', 'page');
      else link.removeAttribute('aria-current');
    }
    transition.apply(location, { announcement: title, title: `${title} · StateBloom app` });
  }

  // A click on a link to a page of this app changes the page without loading a new document.
  document.addEventListener('click', (event) => {
    const link = event.target instanceof Element ? event.target.closest('a') : null;
    if (link === null) return;
    const { hash, origin, pathname, search, target } = link;
    const sameOrigin = origin === window.location.origin;
    const download = link.hasAttribute('download');
    if (!shouldHandleLinkClick(event, { download, sameOrigin, target })) return;
    event.preventDefault();
    navigator.navigate(`${pathname}${search}${hash}`);
  });

  navigator.subscribe(show);
  show();
}
