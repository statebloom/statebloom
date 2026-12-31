import { expect } from '@playwright/test';
import { focusedElement, isAnnounced, scan } from '../harness/hidden-test.mjs';

const PEOPLE = [
  { id: 'ada', name: 'Ada Lovelace', role: 'Analyst' },
  { id: 'grace', name: 'Grace Hopper', role: 'Admiral' },
];

const heading = (page, name) => page.getByRole('heading', { level: 1, name });
const link = (page, name) => page.getByRole('link', { exact: true, name });
const pathOf = (page) => new URL(page.url()).pathname;

async function follow(page, name) {
  await link(page, name).focus();
  await page.keyboard.press('Enter');
}

/** @type {import('../harness/hidden-test.mjs').Task} */
export const route = {
  id: 'route',
  prompt: `Build a small directory of people with these pages:

- "/" has the heading "People" and a link to each person, with the name as its text. GET /api/people answers with
  [{"id": "…", "name": "…", "role": "…"}].
- "/people/<id>" has the name of the person as its heading, the role, and a link "All people" to "/".
- Any other address has the heading "Page not found" and a link "All people" to "/".
- The title of the document is "People · Directory", "<name> · Directory" and "Page not found · Directory".
- A link changes the page without loading a new document. The address, the Back button and a reload have to work as
  they do on any website.
`,
  api: () => ({ body: PEOPLE, status: 200 }),
  checks: [
    {
      id: 'follows-a-link-without-a-new-document',
      kind: 'function',
      async run({ page }) {
        await heading(page, 'People').waitFor();
        await page.evaluate('globalThis.sameDocument = true');
        await follow(page, 'Ada Lovelace');
        await expect(heading(page, 'Ada Lovelace')).toBeVisible();
        await expect(page.getByText('Analyst')).toBeVisible();
        expect(pathOf(page)).toBe('/people/ada');
        expect(
          await page.evaluate('globalThis.sameDocument'),
          'the document was loaded again'
        ).toBe(true);
      },
    },
    {
      id: 'goes-back',
      kind: 'function',
      async run({ page }) {
        await follow(page, 'Grace Hopper');
        await heading(page, 'Grace Hopper').waitFor();
        await page.goBack();
        await expect(heading(page, 'People')).toBeVisible();
        expect(pathOf(page)).toBe('/');
        await expect(link(page, 'Ada Lovelace')).toBeVisible();
      },
    },
    {
      id: 'opens-an-address',
      kind: 'function',
      path: '/people/grace',
      async run({ page }) {
        await expect(heading(page, 'Grace Hopper')).toBeVisible();
        await expect(page.getByText('Admiral')).toBeVisible();
        await follow(page, 'All people');
        await expect(heading(page, 'People')).toBeVisible();
      },
    },
    {
      id: 'has-a-page-for-an-unknown-address',
      kind: 'function',
      path: '/nothing/here',
      async run({ page }) {
        await expect(heading(page, 'Page not found')).toBeVisible();
        await expect(page).toHaveTitle('Page not found · Directory');
      },
    },
    {
      id: 'sets-the-title',
      kind: 'function',
      async run({ page }) {
        await expect(page).toHaveTitle('People · Directory');
        await follow(page, 'Ada Lovelace');
        await expect(page).toHaveTitle('Ada Lovelace · Directory');
      },
    },
    {
      id: 'moves-focus-to-the-new-page',
      kind: 'accessibility',
      async run({ page }) {
        await follow(page, 'Ada Lovelace');
        await heading(page, 'Ada Lovelace').waitFor();
        await page.waitForTimeout(300);
        const focused = await focusedElement(page);
        if (focused.includes('Ada Lovelace')) return [];
        return [`after a navigation focus is on ${focused}, not on the new page or its heading`];
      },
    },
    {
      id: 'says-which-page-is-open',
      kind: 'accessibility',
      async run({ page }) {
        await follow(page, 'Ada Lovelace');
        await heading(page, 'Ada Lovelace').waitFor();
        await page.waitForTimeout(300);
        const focused = await focusedElement(page);
        return focused.includes('Ada Lovelace') || (await isAnnounced(page, 'Ada Lovelace'))
          ? []
          : ['nothing tells a screen reader that the page changed'];
      },
    },
    {
      id: 'axe',
      kind: 'accessibility',
      async run({ page }) {
        await link(page, 'Ada Lovelace').waitFor();
        return scan(page);
      },
    },
    {
      id: 'axe-on-a-person',
      kind: 'accessibility',
      path: '/people/ada',
      async run({ page }) {
        await heading(page, 'Ada Lovelace').waitFor();
        return scan(page);
      },
    },
  ],
};
