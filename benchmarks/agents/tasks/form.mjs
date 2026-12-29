import { expect } from '@playwright/test';
import { focusedElement, isAnnounced, scan, shown } from '../harness/hidden-test.mjs';

const EMAIL_ERROR = 'Enter an email address.';
const PASSWORD_ERROR = 'Use at least 12 characters.';
const TERMS_ERROR = 'Accept the terms to go on.';
const TAKEN = 'This email is already in use.';

const field = (page, name) => page.getByRole('textbox', { exact: true, name });
// A password field has no role.
const password = (page) => page.getByLabel('Password', { exact: true });
const submit = (page) => page.getByRole('button', { name: 'Create account' }).click();

async function fill(page) {
  await field(page, 'Email').fill('ada@example.com');
  await password(page).fill('correct horse battery');
  await page.getByRole('checkbox', { name: 'I accept the terms' }).focus();
  await page.keyboard.press('Space');
}

const created = (page) =>
  expect(page.getByRole('heading', { name: 'Account created' })).toBeVisible({ timeout: 3000 });

/** @type {import('../harness/hidden-test.mjs').Task} */
export const form = {
  id: 'form',
  prompt: `Build a page for signing up, at the address "/".

- The heading is "Create account".
- The form has a text field "Email", a password field "Password", a checkbox "I accept the terms" and a button
  "Create account".
- The form is checked when the user submits it. While something is wrong, nothing is sent, and each wrong field
  shows its message beside it:
  - an email without "@": "${EMAIL_ERROR}"
  - a password under 12 characters: "${PASSWORD_ERROR}"
  - the terms not accepted: "${TERMS_ERROR}"
- When everything is right, send POST /api/accounts with the JSON {"email": "…", "password": "…"}.
- The server answers 201 when it made the account. Then show the heading "Account created" in place of the form.
- It answers 422 with {"field": "email", "message": "…"} when the email cannot be used. Then show that message at
  the field Email and keep what the user wrote.
`,
  api: () => ({ body: { id: 'a1' }, status: 201 }),
  checks: [
    {
      id: 'blocks-an-invalid-form',
      kind: 'function',
      async run({ page, requests }) {
        await submit(page);
        for (const text of [EMAIL_ERROR, PASSWORD_ERROR, TERMS_ERROR]) {
          await expect(shown(page, text)).toBeVisible({ timeout: 2000 });
        }
        expect(requests).toEqual([]);
      },
    },
    {
      id: 'sends-a-valid-form-with-enter',
      kind: 'function',
      async run({ page, requests }) {
        await fill(page);
        await password(page).focus();
        await page.keyboard.press('Enter');
        await created(page);
        expect(requests).toEqual([
          {
            body: { email: 'ada@example.com', password: 'correct horse battery' },
            method: 'POST',
            path: '/api/accounts',
          },
        ]);
      },
    },
    {
      id: 'accepts-a-corrected-form',
      kind: 'function',
      async run({ page }) {
        await submit(page);
        await fill(page);
        await submit(page);
        await created(page);
      },
    },
    {
      api: () => ({ body: { field: 'email', message: TAKEN }, status: 422 }),
      id: 'shows-what-the-server-refuses',
      kind: 'function',
      async run({ page }) {
        await fill(page);
        await submit(page);
        await expect(shown(page, TAKEN)).toBeVisible({ timeout: 2000 });
        await expect(field(page, 'Email')).toHaveValue('ada@example.com');
        await expect(page.getByRole('heading', { name: 'Account created' })).toHaveCount(0);
      },
    },
    {
      id: 'ties-a-message-to-its-field',
      kind: 'accessibility',
      async run({ page }) {
        await submit(page);
        for (const [control, message] of /** @type {const} */ ([
          [field(page, 'Email'), EMAIL_ERROR],
          [password(page), PASSWORD_ERROR],
        ])) {
          await expect(control).toHaveAttribute('aria-invalid', 'true', { timeout: 2000 });
          const text = await control.evaluate((el) =>
            ['aria-describedby', 'aria-errormessage']
              .flatMap((name) => (el.getAttribute(name) ?? '').split(/\s+/))
              .map((id) => el.getRootNode()['getElementById'](id)?.textContent ?? '')
              .join(' ')
          );
          expect(text).toContain(message);
        }
      },
    },
    {
      id: 'moves-focus-to-the-first-wrong-field',
      kind: 'accessibility',
      async run({ page }) {
        await submit(page);
        await expect(field(page, 'Email')).toBeFocused({ timeout: 2000 });
      },
    },
    {
      id: 'says-that-the-account-was-created',
      kind: 'accessibility',
      async run({ page }) {
        await fill(page);
        await submit(page);
        await created(page);
        const focused = await focusedElement(page);
        if (focused.includes('Account created')) return [];
        return (await isAnnounced(page, 'Account created'))
          ? []
          : [`after the account was created focus is on ${focused}, and nothing announced it`];
      },
    },
    { id: 'axe', kind: 'accessibility', run: ({ page }) => scan(page) },
    {
      id: 'axe-with-messages',
      kind: 'accessibility',
      async run({ page }) {
        const before = await scan(page);
        await submit(page);
        await shown(page, EMAIL_ERROR).waitFor();
        return (await scan(page)).filter((violation) => !before.includes(violation));
      },
    },
  ],
};
