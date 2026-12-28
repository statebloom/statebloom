// Each element exposes one role and name, on the tag or inside it and never both, and passes an axe
// scan with the package's stylesheet.
import './test-setup.js';
import axe from 'axe-core';
import { afterEach, beforeAll, describe, expect, it } from 'vitest';
import { page } from 'vitest/browser';
import { FIXTURES, loadStyles, mountElement } from './elements.test.support.js';

beforeAll(async () => {
  await loadStyles();
  for (const { define } of FIXTURES) define();
});
afterEach(() => document.body.replaceChildren());

type Role = Parameters<typeof page.getByRole>[0];
const withRole = (role: Role, name: string): Element[] =>
  page.getByRole(role, { exact: true, name }).elements();

describe('accessibility of the elements', () => {
  it.each(FIXTURES)('<$tag> has no axe violation', async ({ options, tag }) => {
    const element = mountElement(tag, options[0] as never);
    // Those whose content is the page's.
    if (['sb-app-shell', 'sb-badge', 'sb-card', 'sb-side-nav'].includes(tag)) element.append('3');
    // Page-level rules do not apply to a fragment.
    const { violations } = await axe.run(element, {
      rules: { region: { enabled: false } },
    });
    expect(violations.map(({ help, id }) => `${id}: ${help}`)).toEqual([]);
  });

  it.each<[Role, string, () => Element]>([
    ['img', '3 unread', () => mountElement('sb-badge', { label: '3 unread' })],
    ['navigation', 'Trail', () => mountElement('sb-breadcrumb', { items: [], label: 'Trail' })],
    [
      'navigation',
      'Results',
      () => mountElement('sb-pagination', { label: 'Results', page: 1, pageCount: 2 }),
    ],
    [
      'heading',
      'Offline',
      () => mountElement('sb-callout', { heading: 'Offline', headingLevel: 3 }),
    ],
    [
      'button',
      'Dismiss',
      () => mountElement('sb-callout', { dismissible: true, heading: 'Saved' }),
    ],
    ['heading', 'No crews', () => mountElement('sb-empty-state', { heading: 'No crews' })],
    ['progressbar', 'Upload', () => mountElement('sb-progress', { label: 'Upload' })],
    [
      'img',
      'Rising',
      () => mountElement('sb-sparkline', { color: 'red', data: [1, 2], label: 'Rising' }),
    ],
  ])('exposes one %s named "%s"', (role, name, mount) => {
    const element = mount();
    const found = withRole(role, name);
    expect(found).toHaveLength(1);
    expect(element.contains(found[0]!)).toBe(true);
  });

  it('exposes one status for a spinner and one alert for an error state', () => {
    mountElement('sb-spinner', {});
    mountElement('sb-error-state', { message: 'Load failed' });
    expect(page.getByRole('status').elements()).toHaveLength(1);
    expect(page.getByRole('alert').elements()).toHaveLength(1);
  });
});
