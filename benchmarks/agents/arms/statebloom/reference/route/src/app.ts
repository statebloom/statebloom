import '@statebloom/ui/styles.css';
import {
  createHistoryNavigator,
  createRouteTransition,
  matchRoutes,
  shouldHandleLinkClick,
} from '@statebloom/router';
import { html, nothing, render, type TemplateResult } from '@statebloom/view';

interface Person {
  readonly id: string;
  readonly name: string;
  readonly role: string;
}

const ROUTES = [{ path: '/' }, { path: '/people/:id' }];
const navigator = createHistoryNavigator();
const outlet = document.getElementById('page')!;
const transition = createRouteTransition({ getContainer: () => outlet });
const all = html`<p><a href="/">All people</a></p>`;
let people: readonly Person[] = [];

function pageFor(pathname: string): { body: TemplateResult; heading: string } {
  const match = matchRoutes(ROUTES, pathname)?.at(-1);
  if (match?.route.path === '/') {
    const links = people.map(
      ({ id, name }) => html`<li><a href=${`/people/${id}`}>${name}</a></li>`
    );
    return {
      body: html`<ul class="sb-stack">
        ${links}
      </ul>`,
      heading: 'People',
    };
  }
  const person = people.find(({ id }) => id === match?.params.id);
  if (person === undefined) return { body: all, heading: 'Page not found' };
  return {
    body: html`<p>${person.role}</p>
      ${all}`,
    heading: person.name,
  };
}

function show(): void {
  const location = navigator.getLocation();
  const { body, heading } = pageFor(location.pathname);
  // A new heading for each page, so that focus on it is a change.
  render(nothing, outlet);
  render(
    html`<h1>${heading}</h1>
      ${body}`,
    outlet
  );
  transition.apply(location, { announcement: heading, title: `${heading} · Directory` });
}

document.addEventListener('click', (event) => {
  const link = event.target instanceof Element ? event.target.closest('a') : null;
  if (link === null) return;
  const sameOrigin = link.origin === window.location.origin;
  if (!shouldHandleLinkClick(event, { download: false, sameOrigin, target: link.target })) return;
  event.preventDefault();
  navigator.navigate(link.pathname);
});

const failure = document.getElementById('app-failed');
if (failure?.hidden) failure.remove();

void fetch('/api/people')
  .then((response) => response.json())
  .catch(() => [])
  .then((loaded: readonly Person[]) => {
    people = loaded;
    navigator.subscribe(show);
    show();
  });
