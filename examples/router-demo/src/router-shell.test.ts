// @vitest-environment happy-dom
// The router loop in a DOM: each navigation renders the route's view, moves focus to its heading
// and sets the title; a query-only change leaves focus where the user is. happy-dom has no layout,
// so this checks which element has focus, not that it is visible.
import { createMemoryNavigator, setCurrentMatch } from '@statebloom/router';
import { teardownAnnouncer } from '@statebloom/view/announcer';
import { afterEach, describe, expect, it } from 'vitest';
import { startRouter } from './router-shell.js';

let stop: (() => void) | undefined;
afterEach(() => {
  stop?.();
  stop = undefined;
  document.body.replaceChildren();
  setCurrentMatch({}, '/');
  teardownAnnouncer();
});

function setup(path = '/') {
  const navigator = createMemoryNavigator([path]);
  const main = document.createElement('main');
  document.body.append(main);
  stop = startRouter(navigator, main);
  return { navigator, main };
}

describe('router shell', () => {
  it('renders the first location without moving focus, and sets the title', () => {
    const { main } = setup();
    expect(main.querySelector('h1')?.textContent).toBe('Home');
    expect(document.activeElement).toBe(document.body);
    expect(document.title).toBe('Home · Router demo');
  });

  it('renders the param from currentMatch and follows a change of it', () => {
    const { navigator, main } = setup('/things/42');
    expect(main.querySelector('h1')?.textContent).toBe('Thing 42');
    navigator.navigate('/things/7');
    expect(main.querySelector('h1')?.textContent).toBe('Thing 7');
    expect(document.title).toBe('Thing 7 · Router demo');
  });

  it('navigates on a link click instead of loading a document', () => {
    const { navigator, main } = setup();
    const link = main.querySelector('a');
    const click = new MouseEvent('click', { bubbles: true, cancelable: true, button: 0 });
    link?.dispatchEvent(click);
    expect(click.defaultPrevented).toBe(true);
    expect(navigator.getLocation().pathname).toBe('/things/42');
  });

  // docgen-example:start focus-test
  it('moves focus to the new heading on navigation, and not on a query-only change', () => {
    const { navigator, main } = setup();

    navigator.navigate('/things/42');
    const heading = main.querySelector('h1');
    expect(heading?.textContent).toBe('Thing 42');
    expect(document.activeElement).toBe(heading);
    expect(document.title).toBe('Thing 42 · Router demo');

    // A filter bound to the URL changes only the query: focus stays in the field.
    const filter = document.createElement('input');
    document.body.append(filter);
    filter.focus();
    navigator.navigate('?sort=name');
    expect(document.activeElement).toBe(filter);
  });
  // docgen-example:end focus-test

  it('shows the catch-all page for an id the route guard rejects', () => {
    const { navigator, main } = setup();
    navigator.navigate('/things/not-a-number');
    expect(main.querySelector('h1')?.textContent).toBe('Not found');
    expect(document.activeElement).toBe(main.querySelector('h1'));
  });
});
