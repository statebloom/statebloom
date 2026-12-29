import { expect } from '@playwright/test';
import { scan } from '../harness/hidden-test.mjs';

const nickname = (page) =>
  page.locator('sb-input').getByRole('textbox', { exact: true, name: 'Nickname' });

/** @type {import('../harness/hidden-test.mjs').Task} */
export const reactField = {
  id: 'react-field',
  prompt: `This React application shows a profile form. Add a text field "Nickname" to it, after "Name", with the
\`<sb-input>\` element of \`@statebloom/ui\`, which is installed. The rest of the form stays as it is.

- The hint of the field is "Shown to other people".
- The greeting under the form says "Hello, <nickname>" while the user types, and "Hello, <name>" while the nickname is
  empty.
- "Reset" empties it, as it does the other fields.
- "Save" sends it with the others: PUT /api/profile with the JSON {"name": "…", "nickname": "…", "city": "…"}.
`,
  api: () => ({ body: {}, status: 200 }),
  checks: [
    {
      id: 'uses-the-element',
      kind: 'function',
      async run({ page }) {
        await expect(nickname(page)).toBeVisible();
        await expect(page.getByRole('textbox')).toHaveCount(3);
      },
    },
    {
      id: 'follows-what-the-user-types',
      kind: 'function',
      async run({ page }) {
        await page.getByRole('textbox', { exact: true, name: 'Name' }).fill('Ada');
        await expect(page.getByText('Hello, Ada')).toBeVisible();
        await nickname(page).pressSequentially('Countess');
        await expect(page.getByText('Hello, Countess')).toBeVisible();
        await expect(nickname(page)).toHaveValue('Countess');
      },
    },
    {
      id: 'is-reset',
      kind: 'function',
      async run({ page }) {
        await nickname(page).fill('Countess');
        await page.getByRole('button', { name: 'Reset' }).click();
        await expect(nickname(page)).toHaveValue('');
        await expect(page.getByText('Hello, Countess')).toHaveCount(0);
      },
    },
    {
      id: 'is-sent',
      kind: 'function',
      async run({ page, requests }) {
        await page.getByRole('textbox', { exact: true, name: 'Name' }).fill('Ada');
        await nickname(page).fill('Countess');
        await page.getByRole('textbox', { exact: true, name: 'City' }).fill('London');
        await page.getByRole('button', { name: 'Save' }).click();
        await expect
          .poll(() => requests.at(-1)?.body)
          .toEqual({
            city: 'London',
            name: 'Ada',
            nickname: 'Countess',
          });
      },
    },
    {
      id: 'ties-the-hint-to-the-field',
      kind: 'accessibility',
      async run({ page }) {
        await expect(nickname(page)).toHaveAccessibleDescription(/Shown to other people/);
      },
    },
    { id: 'axe', kind: 'accessibility', run: ({ page }) => scan(page) },
  ],
};
