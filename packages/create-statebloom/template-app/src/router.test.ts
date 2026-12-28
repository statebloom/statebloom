// @vitest-environment happy-dom
// What a navigation does for someone who does not see the page change: the title, the focus and the
// current link.
import { createMemoryNavigator } from '@statebloom/router';
import { expect, it } from 'vitest';
import { startRouter } from './router';

it('shows the page of the address, sets the title and moves focus to the heading', () => {
  document.body.innerHTML = `
    <header><nav><a href="/">Tasks</a><a href="/summary">Summary</a></nav></header>
    <main></main>`;
  const navigator = createMemoryNavigator(['/']);
  startRouter(navigator, document.querySelector('main')!);
  expect(document.title).toBe('Tasks · StateBloom app');
  // Loading the page is no navigation, so focus stays where the browser put it.
  expect(document.activeElement).toBe(document.body);

  document.querySelector<HTMLAnchorElement>('a[href="/summary"]')!.click();
  const heading = document.querySelector('h1');
  expect(heading?.textContent).toBe('Summary');
  expect(document.activeElement).toBe(heading);
  expect(document.title).toBe('Summary · StateBloom app');
  expect(document.querySelector('[aria-current]')?.textContent).toBe('Summary');

  navigator.navigate('/nowhere');
  expect(document.querySelector('h1')?.textContent).toBe('Page not found');
});
