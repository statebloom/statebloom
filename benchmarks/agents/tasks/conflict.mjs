import { expect } from '@playwright/test';
import { focusedElement, isAnnounced, scan, shown } from '../harness/hidden-test.mjs';

const NOTICE = 'Someone else changed this note.';
const THEIRS = 'Buy bread and butter';
const MINE = 'Buy rye bread';

const button = (page, name) => page.getByRole('button', { exact: true, name });
const notes = (method) =>
  method === 'GET' && {
    body: [
      { id: 'n1', revision: 1, title: 'Buy bread' },
      { id: 'n2', revision: 4, title: 'Call Ada' },
    ],
    status: 200,
  };

/** A server where another user changed the first note to revision 7, unless the write names that one. */
const conflicting = ({ body, method }) =>
  notes(method) ||
  (body.revision === 7
    ? { body: { id: 'n1', revision: 8, title: body.title }, status: 200 }
    : { body: { id: 'n1', revision: 7, title: THEIRS }, status: 409 });

/** A server that takes a second for each write and accepts it. */
const slow = ({ body, method }) =>
  notes(method) || {
    body: { id: 'n1', revision: body.revision + 1, title: body.title },
    delayMs: 1000,
    status: 200,
  };

async function rename(page, from, to) {
  await button(page, `Edit ${from}`).focus();
  await page.keyboard.press('Enter');
  await page.getByRole('textbox', { exact: true, name: 'Title' }).fill(to);
  await button(page, 'Save').focus();
  await page.keyboard.press('Enter');
}

const writes = (requests) => requests.filter(({ method }) => method === 'PUT');

async function meetConflict(page) {
  await rename(page, 'Buy bread', MINE);
  await expect(shown(page, NOTICE)).toBeVisible({ timeout: 3000 });
}

/** @type {import('../harness/hidden-test.mjs').Task} */
export const conflict = {
  id: 'conflict',
  prompt: `Build a page for notes, at the address "/". Several people change the same notes.

- The heading is "Notes". GET /api/notes answers with [{"id": "…", "title": "…", "revision": 1}].
- Show the notes as a list. A note with the title T has a button "Edit T". It opens a text field "Title" with the title
  in it, and the buttons "Save" and "Cancel".
- "Save" shows the new title in the list at once, before the server has answered, and sends PUT /api/notes/<id> with
  {"title": "…", "revision": …}. The revision is the last one the application knows of the note.
- The server answers 200 with {"id", "title", "revision"} when it stored the title.
- It answers 409 with the note as it is on the server, {"id", "title", "revision"}, when someone else changed the note
  first. Then show the text "${NOTICE}", both titles, and the buttons "Keep mine" and
  "Use theirs".
- "Keep mine" sends the user's title again, with the revision of the server. "Use theirs" takes the title of the server.
  After either, the text and the two buttons go away.
- What the user wrote is never dropped without that choice.
`,
  api: slow,
  checks: [
    {
      id: 'shows-a-write-at-once',
      kind: 'function',
      async run({ page, requests }) {
        await rename(page, 'Buy bread', MINE);
        await expect(button(page, `Edit ${MINE}`)).toBeVisible({ timeout: 600 });
        expect(writes(requests)).toEqual([
          { body: { revision: 1, title: MINE }, method: 'PUT', path: '/api/notes/n1' },
        ]);
      },
    },
    {
      id: 'writes-against-the-new-revision',
      kind: 'function',
      async run({ page, requests }) {
        await rename(page, 'Buy bread', MINE);
        await page.waitForTimeout(1500);
        await rename(page, MINE, 'Buy flour');
        await expect
          .poll(() => writes(requests).at(-1)?.body)
          .toEqual({
            revision: 2,
            title: 'Buy flour',
          });
      },
    },
    {
      api: conflicting,
      id: 'shows-a-conflict',
      kind: 'function',
      async run({ page }) {
        await meetConflict(page);
        await expect(shown(page, THEIRS)).toBeVisible();
        await expect(shown(page, MINE)).toBeVisible();
        await expect(button(page, 'Keep mine')).toBeVisible();
        await expect(button(page, 'Use theirs')).toBeVisible();
      },
    },
    {
      api: conflicting,
      id: 'keeps-mine',
      kind: 'function',
      async run({ page, requests }) {
        await meetConflict(page);
        await button(page, 'Keep mine').click();
        await expect(page.getByText(NOTICE)).toHaveCount(0);
        await expect(button(page, `Edit ${MINE}`)).toBeVisible();
        expect(writes(requests).at(-1)?.body).toEqual({ revision: 7, title: MINE });
      },
    },
    {
      api: conflicting,
      id: 'uses-theirs',
      kind: 'function',
      async run({ page, requests }) {
        await meetConflict(page);
        await button(page, 'Use theirs').click();
        await expect(page.getByText(NOTICE)).toHaveCount(0);
        await expect(button(page, `Edit ${THEIRS}`)).toBeVisible();
        expect(writes(requests)).toHaveLength(1);
      },
    },
    {
      api: conflicting,
      id: 'announces-the-conflict',
      kind: 'accessibility',
      async run({ page }) {
        await meetConflict(page);
        if (await isAnnounced(page, NOTICE)) return [];
        return (await focusedElement(page)).includes(NOTICE)
          ? []
          : ['nothing tells a screen reader about the conflict'];
      },
    },
    {
      id: 'moves-focus-into-the-field',
      kind: 'accessibility',
      async run({ page }) {
        await button(page, 'Edit Call Ada').focus();
        await page.keyboard.press('Enter');
        await expect(page.getByRole('textbox', { exact: true, name: 'Title' })).toBeFocused();
      },
    },
    {
      id: 'keeps-focus-after-save',
      kind: 'accessibility',
      async run({ page }) {
        await rename(page, 'Buy bread', MINE);
        await button(page, `Edit ${MINE}`).waitFor();
        await page.waitForTimeout(200);
        return (await focusedElement(page)) === 'body' ? ['focus falls to <body> after Save'] : [];
      },
    },
    {
      api: conflicting,
      id: 'keeps-focus-after-the-choice',
      kind: 'accessibility',
      async run({ page }) {
        await meetConflict(page);
        await button(page, 'Use theirs').focus();
        await page.keyboard.press('Enter');
        await shown(page, NOTICE).waitFor({ state: 'detached' });
        await page.waitForTimeout(200);
        return (await focusedElement(page)) === 'body'
          ? ['focus falls to <body> after the choice']
          : [];
      },
    },
    {
      api: conflicting,
      id: 'axe-with-a-conflict',
      kind: 'accessibility',
      async run({ page }) {
        await meetConflict(page);
        return scan(page);
      },
    },
  ],
};
