import { expect } from '@playwright/test';
import { focusedElement, scan } from '../harness/hidden-test.mjs';

const SONGS = ['Aria', 'Bolero', 'Canon', 'Dirge', 'Etude'].map((title, index) => ({
  id: `s${index + 1}`,
  title,
}));

const note = (page, title) => page.getByRole('textbox', { exact: true, name: `Note for ${title}` });
const button = (page, name) => page.getByRole('button', { exact: true, name });

/** The titles in the order of their "Remove" buttons. */
const order = (page) =>
  expect.poll(
    async () =>
      [...(await page.locator('body').ariaSnapshot()).matchAll(/button "Remove (\w+)"/g)].map(
        ([, title]) => title
      ),
    { timeout: 3000 }
  );

async function press(page, name) {
  await button(page, name).focus();
  await page.keyboard.press('Enter');
}

/** @type {import('../harness/hidden-test.mjs').Task} */
export const list = {
  id: 'list',
  prompt: `Build a page that shows the queue of a music player, at the address "/".

- The heading is "Queue". GET /api/queue answers with the songs in order: [{"id": "…", "title": "…"}].
- Show them as a list. The row of a song called T has its title, a text field "Note for T" and the buttons "Move up T",
  "Move down T" and "Remove T".
- "Move up" and "Move down" change the place with the neighbor. The first song cannot move up and the last cannot move
  down.
- "Remove" takes the song out at once.
- What the user wrote in a note stays with its song when songs move or go. Notes are not sent to the server.
- A line above the list says how many there are: "5 songs", "1 song".
`,
  api: () => ({ body: SONGS, status: 200 }),
  checks: [
    {
      id: 'shows-the-songs-in-order',
      kind: 'function',
      async run({ page }) {
        await order(page).toEqual(['Aria', 'Bolero', 'Canon', 'Dirge', 'Etude']);
        await expect(page.getByText('5 songs')).toBeVisible();
      },
    },
    {
      id: 'moves-a-song',
      kind: 'function',
      async run({ page }) {
        await press(page, 'Move down Aria');
        await order(page).toEqual(['Bolero', 'Aria', 'Canon', 'Dirge', 'Etude']);
        await press(page, 'Move up Etude');
        await order(page).toEqual(['Bolero', 'Aria', 'Canon', 'Etude', 'Dirge']);
      },
    },
    {
      id: 'keeps-a-note-with-its-song',
      kind: 'function',
      async run({ page }) {
        await note(page, 'Canon').fill('play twice');
        await press(page, 'Move up Canon');
        await press(page, 'Remove Aria');
        await order(page).toEqual(['Canon', 'Bolero', 'Dirge', 'Etude']);
        await expect(note(page, 'Canon')).toHaveValue('play twice');
        await expect(note(page, 'Bolero')).toHaveValue('');
      },
    },
    {
      id: 'keeps-the-row-of-a-song',
      kind: 'function',
      async run({ page }) {
        const row = await note(page, 'Canon').elementHandle();
        await press(page, 'Move up Canon');
        await order(page).toEqual(['Aria', 'Canon', 'Bolero', 'Dirge', 'Etude']);
        const same = await note(page, 'Canon').evaluate((now, before) => now === before, row);
        expect(same, 'the field of a moved song is a new element').toBe(true);
      },
    },
    {
      id: 'counts',
      kind: 'function',
      async run({ page }) {
        for (const title of ['Aria', 'Bolero', 'Canon', 'Dirge'])
          await press(page, `Remove ${title}`);
        await expect(page.getByText('1 song', { exact: true })).toBeVisible();
      },
    },
    {
      id: 'stops-at-the-ends',
      kind: 'function',
      async run({ page }) {
        await order(page).toEqual(['Aria', 'Bolero', 'Canon', 'Dirge', 'Etude']);
        for (const name of ['Move up Aria', 'Move down Etude']) {
          const edge = button(page, name);
          if ((await edge.count()) > 0) await expect(edge).toBeDisabled();
        }
      },
    },
    {
      id: 'keeps-focus-on-a-moved-song',
      kind: 'accessibility',
      async run({ page }) {
        await press(page, 'Move down Aria');
        await order(page).toEqual(['Bolero', 'Aria', 'Canon', 'Dirge', 'Etude']);
        await expect(button(page, 'Move down Aria')).toBeFocused();
      },
    },
    {
      id: 'keeps-focus-when-a-song-reaches-the-end',
      kind: 'accessibility',
      async run({ page }) {
        await press(page, 'Move down Dirge');
        await order(page).toEqual(['Aria', 'Bolero', 'Canon', 'Etude', 'Dirge']);
        const focused = await focusedElement(page);
        return focused === 'body' ? ['focus falls to <body> when a song reaches the end'] : [];
      },
    },
    {
      id: 'keeps-focus-when-a-song-goes',
      kind: 'accessibility',
      async run({ page }) {
        await press(page, 'Remove Canon');
        await order(page).toEqual(['Aria', 'Bolero', 'Dirge', 'Etude']);
        const focused = await focusedElement(page);
        return focused === 'body' ? ['focus falls to <body> when a song is removed'] : [];
      },
    },
    {
      id: 'is-a-list',
      kind: 'accessibility',
      async run({ page }) {
        await expect(page.getByRole('listitem')).toHaveCount(5, { timeout: 3000 });
      },
    },
    {
      id: 'axe',
      kind: 'accessibility',
      async run({ page }) {
        await note(page, 'Aria').waitFor();
        return scan(page);
      },
    },
  ],
};
