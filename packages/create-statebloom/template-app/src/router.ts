// The pages of the app. `startRouter` shows the one the address names and, after each navigation,
// moves focus to the heading of the new page, which a screen reader then reads, and sets the title.
// To add a page, add its route here and a link to it in index.html.
import { startRouter, type RouterNavigator } from '@statebloom/router';
import { html, nothing, render, type TemplateResult } from '@statebloom/view';
import './summary-page';
import './tasks-page';

const page = (name: string, view: TemplateResult) => ({
  name,
  mount: (outlet: HTMLElement) => {
    render(view, outlet);
    return () => render(nothing, outlet);
  },
});

const PAGES = {
  '/': page('Tasks', html`<sb-tasks-page></sb-tasks-page>`),
  '/summary': page('Summary', html`<sb-summary-page></sb-summary-page>`),
  '*': page(
    'Page not found',
    html`<div class="sb-stack">
      <h1 class="sb-heading" data-size="lg">Page not found</h1>
      <p class="sb-text"><a href="/">Go to the tasks</a></p>
    </div>`
  ),
};

const ROUTES = Object.entries(PAGES).map(([path, { mount }]) => ({ path, mount }));

/** Shows the page of the current address in `outlet`, then the page of each navigation. */
export function startPages(navigator: RouterNavigator, outlet: HTMLElement): void {
  startRouter({
    navigator,
    routes: ROUTES,
    container: outlet,
    title: (match) => {
      const { name } = PAGES[(match?.route.path ?? '*') as keyof typeof PAGES];
      return { title: `${name} · StateBloom app`, announcement: name };
    },
  });

  const markCurrentLink = (): void => {
    const { pathname } = navigator.getLocation();
    for (const link of document.querySelectorAll<HTMLAnchorElement>('header nav a')) {
      if (link.pathname === pathname) link.setAttribute('aria-current', 'page');
      else link.removeAttribute('aria-current');
    }
  };
  navigator.subscribe(markCurrentLink);
  markCurrentLink();
}
