// A declarative form in a dialog with Save and Cancel in the footer (#672): the form leaves its own
// buttons out, and the footer's act on it through the `form` attribute.
import '../test-setup.js';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import { page, userEvent } from 'vitest/browser';
import { openDialog, type DialogAction, type DialogHandle } from '../dialog.js';
import { declarativeForm, type DeclarativeField } from './declarative-form-element.js';

const FORM_ID = 'edit-form';

const FIELDS: readonly DeclarativeField[] = [
  { kind: 'input', label: 'Mail', name: 'mail', type: 'email' },
  ...Array.from({ length: 20 }, (_, index) => ({
    kind: 'input' as const,
    label: `Line ${index}`,
    name: `line${index}`,
  })),
];

let handle: DialogHandle | undefined;
let sheet: HTMLLinkElement;
/** The commits in flight, each to resolve or reject. */
let commits: PromiseWithResolvers<void>[];
let reported: boolean[];

beforeAll(async () => {
  sheet = document.createElement('link');
  sheet.rel = 'stylesheet';
  sheet.href = new URL('../../styles.css', import.meta.url).href;
  const loaded = Promise.withResolvers<Event>();
  sheet.onload = loaded.resolve;
  sheet.onerror = loaded.reject;
  document.head.append(sheet);
  await loaded.promise;
  await page.viewport(1024, 600);
});

afterAll(async () => {
  sheet.remove();
  await page.viewport(414, 896);
});

afterEach(() => {
  handle?.destroy();
  handle = undefined;
  document.body.replaceChildren();
});

function actions(loading: boolean): DialogAction[] {
  return [
    {
      id: 'cancel',
      label: 'Cancel',
      variant: 'outline',
      attrs: { 'aria-disabled': loading ? 'true' : undefined },
      onSelect: () => {
        if (!loading) handle?.destroy();
      },
    },
    { id: 'reset', label: 'Reset', type: 'reset', form: FORM_ID, onSelect: () => undefined },
    {
      id: 'save',
      label: 'Save',
      type: 'submit',
      form: FORM_ID,
      loading,
      onSelect: () => undefined,
    },
  ];
}

async function open() {
  commits = [];
  reported = [];
  handle = openDialog({
    heading: 'Edit',
    actions: actions(false),
    onClose: () => handle?.destroy(),
    body: declarativeForm({
      formId: FORM_ID,
      hideActions: true,
      fields: FIELDS,
      initialValues: { mail: 'ada@example.com' },
      parse: (draft) =>
        String(draft['mail']).includes('@')
          ? { success: true, data: draft }
          : {
              success: false,
              error: { issues: [{ path: ['mail'], message: 'Enter an address.' }] },
            },
      commit: () => {
        const commit = Promise.withResolvers<void>();
        commits.push(commit);
        return commit.promise;
      },
      onLoadingChange: ({ loading }) => {
        reported.push(loading);
        handle?.update({ actions: actions(loading) });
      },
      submitLabel: 'Save',
    }),
  });
  await expect.poll(() => document.querySelector('[name="line19"]')).not.toBeNull();
  for (const animation of document.getAnimations()) animation.finish();
  const form = document.querySelector('sb-declarative-form')!;
  const button = (name: string) =>
    [...document.querySelectorAll<HTMLButtonElement>('[data-dialog-actions] button')].find(
      (candidate) => candidate.textContent?.trim().startsWith(name)
    )!;
  return {
    form,
    button,
    mail: document.querySelector<HTMLInputElement>('input[type="email"]')!,
  };
}

const onScreen = (element: Element): boolean => {
  const box = element.getBoundingClientRect();
  const at = document.elementFromPoint(box.x + box.width / 2, box.y + box.height / 2);
  return box.height > 0 && element.contains(at);
};

describe('a declarative form with its buttons in the footer of a dialog', () => {
  it('shows Save and Cancel without scrolling, and draws no buttons of its own', async () => {
    const { form, button } = await open();

    expect(form.querySelector('button')).toBeNull();
    expect(onScreen(document.querySelector('[name="line19"]')!)).toBe(false);
    expect(onScreen(button('Save'))).toBe(true);
    expect(onScreen(button('Cancel'))).toBe(true);
  });

  it('submits at Enter, is busy until the commit settles, and takes the focus to a failure', async () => {
    const { form, button, mail } = await open();

    await userEvent.click(mail);
    await userEvent.keyboard('{Enter}');
    expect(commits).toHaveLength(1);
    expect(form.loading).toBe(true);
    expect(form.matches(':state(loading)')).toBe(true);
    await expect.poll(() => button('Save').getAttribute('aria-disabled')).toBe('true');
    // A second Enter and a press on each button change nothing while busy.
    await userEvent.keyboard('{Enter}');
    await userEvent.click(button('Save'), { force: true });
    await userEvent.click(button('Cancel'), { force: true });
    await userEvent.click(button('Reset'));
    expect(commits).toHaveLength(1);
    expect(form.isConnected).toBe(true);

    commits[0]!.reject(new Error('offline'));
    await expect
      .poll(() => document.activeElement?.hasAttribute('data-validation-summary'))
      .toBe(true);
    expect(form.loading).toBe(false);
    expect(reported).toEqual([true, false]);
    await expect.poll(() => button('Save').hasAttribute('aria-disabled')).toBe(false);
  });

  it('submits and resets from the buttons in the footer', async () => {
    const { button, mail } = await open();

    await userEvent.fill(mail, 'grace@example.com');
    await userEvent.click(button('Reset'));
    expect(mail.value).toBe('ada@example.com');
    await userEvent.click(button('Save'));
    expect(commits).toHaveLength(1);
    commits[0]!.resolve();
    await expect.poll(() => reported).toEqual([true, false]);
  });

  it('keeps a button still while a press on it takes the focus from an invalid field', async () => {
    const { button, mail } = await open();
    // A short panel is centered, so an error that appears during the press would move its footer.
    await userEvent.fill(mail, 'nobody');
    let during: string | null = 'unread';
    button('Save').addEventListener('mouseup', () => (during = mail.getAttribute('aria-invalid')), {
      once: true,
    });

    await userEvent.click(button('Save'));

    expect(during).not.toBe('true');
    await expect.poll(() => mail.getAttribute('aria-invalid')).toBe('true');
    expect(document.activeElement).toBe(mail);
    expect(commits).toHaveLength(0);
  });
});
