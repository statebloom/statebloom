// @vitest-environment node
//
// `DeclarativeFormElement` pointer and focus behaviour observed in real browser engines. Neither
// jsdom nor happy-dom has layout, so only a real engine shows whether a summary rendered on blur
// moves Submit or Cancel between `mousedown` and `mouseup` and swallows the click. The form source is
// bundled by Vite and served from a loopback origin with a small fixture page.
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  chromium,
  firefox,
  webkit,
  type Browser,
  type BrowserType,
  type Page,
} from '@playwright/test';
import { build } from 'vite';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';

import { servePolicyPage, type PolicyPage } from '../../../view/dist/policy-page.test.support.js';
import { scaledTimeout as scaled } from '../timeout-scale.test.support.js';

const here = dirname(fileURLToPath(import.meta.url));
const formPath = resolve(here, 'declarative-form-element.ts');

// `window.calls` records what reached the page: each `submit` event of the inner form (captured on
// the document, so it counts whether or not the form handles it), `cancel` and `commit`. With
// `window.holdCommit` set, a commit stays in flight until the test calls `window.failCommit()`, and
// `window.commitIssues` is what `onCommitError` then returns. `window.trail` lists the focus and
// pointer events with the Cancel button's top edge at each, to explain a click that never came.
const entry = `
import { defineDeclarativeForm } from ${JSON.stringify(formPath)};
defineDeclarativeForm();
window.calls = [];
window.trail = [];
for (const type of ['blur', 'click', 'focus', 'focusin', 'focusout', 'mousedown', 'mousemove',
  'mouseup', 'pointercancel', 'pointerdown', 'pointerup', 'resize']) {
  window.addEventListener(type, (event) => {
    const target = event.target === window ? 'window' : (event.target.dataset?.testid ??
      event.target.name ?? event.target.nodeName);
    const cancel = document.querySelector('[data-testid="cancel"]')?.getBoundingClientRect().top;
    window.trail.push([Math.round(event.timeStamp) + 'ms', type, target,
      'y=' + event.clientY, 'cancel=' + cancel].join(' '));
  }, true);
}
document.addEventListener('submit', () => window.calls.push('submit'), true);
const form = document.getElementById('form');
form.addEventListener('form-cancel', () => window.calls.push('cancel'));
Object.assign(form, {
  cancelLabel: 'Cancel',
  fields: [
    { type: 'email', kind: 'input', label: 'Email', name: 'email' },
    { kind: 'input', label: 'Name', name: 'name' },
    { kind: 'number', label: 'Amount', name: 'amount' },
  ],
  initialValues: { amount: '', email: '', name: '' },
  commit: () => {
    window.calls.push('commit');
    if (!window.holdCommit) return;
    const commit = Promise.withResolvers();
    window.failCommit = () => commit.reject(new Error('offline'));
    return commit.promise;
  },
  commitError: () => window.commitIssues,
  parse: (draft) =>
    String(draft.email).includes('@')
      ? { data: draft, success: true }
      : { error: { issues: [{ message: 'invalid', path: ['email'] }] }, success: false },
  submitLabel: 'Save',
  testIds: { cancel: 'cancel', submit: 'submit' },
});
// A second form holding one select. window.pushOptions writes its options again with the same initial
// value, as a catalog refresh does; window.committed is what the last commit received.
const choice = document.createElement('sb-declarative-form');
choice.id = 'choice';
window.pushOptions = (options) => {
  Object.assign(choice, {
    cancelLabel: 'Cancel',
    fields: [{ kind: 'select', label: 'Size', name: 'size', options }],
    initialValues: { size: 'a' },
    commit: (value) => { window.committed = value; },
    parse: (draft) => ({ data: { ...draft }, success: true }),
    submitLabel: 'Choose',
    testIds: { submit: 'choose' },
  });
};
window.mountChoice = (options) => {
  document.body.append(choice);
  window.pushOptions(options);
};
// A read-only form with every kind of field, named, inside a form of the page's.
window.mountLocked = () => {
  const outer = document.createElement('form');
  outer.id = 'outer';
  const locked = document.createElement('sb-declarative-form');
  locked.id = 'locked';
  locked.name = 'locked';
  locked.readOnly = true;
  const options = [{ label: 'Alpha', value: 'a' }, { label: 'Bravo', value: 'b' }];
  Object.assign(locked, {
    fields: [
      { kind: 'checkbox', label: 'Agree', name: 'agree' },
      { kind: 'checkboxes', label: 'Days', name: 'days', options },
      { kind: 'input', label: 'Title', name: 'title' },
      { kind: 'input', label: 'Mail', name: 'mail', type: 'email' },
      { kind: 'number', label: 'Count', name: 'count' },
      { kind: 'select', label: 'Size', name: 'size', options },
      { kind: 'textarea', label: 'Notes', name: 'notes' },
      { kind: 'select', label: 'Missing', name: 'missing', options, required: true },
    ],
    initialValues: { agree: true, days: ['b'], title: 'Ada', mail: 'none', count: '3', size: 'a',
      notes: 'Hi', missing: 'z' },
    commit: (value) => { window.committed = value; },
    parse: (draft) => ({ data: { ...draft }, success: true }),
    submitLabel: 'Keep',
    testIds: { submit: 'keep' },
  });
  outer.append(locked);
  document.body.append(outer);
};
window.ready = true;
`;

// The summary gets the padding and border of its real styling (\`formClasses.error\`), so inserting
// it moves the buttons by about as much as it does in an application.
const css = `
  [role='alert'] { border: 1px solid; padding: 12px; }
  button { padding: 8px 16px; }
`;

const fixture = `<!doctype html><meta charset="utf-8"><title>declarative form fixture</title>
<link rel="stylesheet" href="/fixture.css">
<sb-declarative-form id="form"></sb-declarative-form>
<script type="module" src="/bundle.js"></script>`;

async function bundle(): Promise<string> {
  const dir = mkdtempSync(join(tmpdir(), 'sb-declarative-form-'));
  try {
    const entryFile = join(dir, 'entry.ts');
    writeFileSync(entryFile, entry);
    const result = await build({
      configFile: false,
      envFile: false,
      logLevel: 'silent',
      root: here,
      build: { write: false, target: 'esnext', minify: false, rollupOptions: { input: entryFile } },
    });
    const outputs = (Array.isArray(result) ? result : [result]).flatMap((r) =>
      'output' in r ? r.output : []
    );
    const chunk = outputs.find((o) => o.type === 'chunk' && o.isEntry);
    if (chunk?.type !== 'chunk') throw new Error('vite produced no chunk');
    return chunk.code;
  } finally {
    rmSync(dir, { force: true, recursive: true });
  }
}

const engines: readonly (readonly [string, BrowserType])[] = [
  ['chromium', chromium],
  ['firefox', firefox],
  ['webkit', webkit],
];

let server: PolicyPage;

beforeAll(async () => {
  const code = await bundle();
  server = await servePolicyPage({ '/': fixture, '/bundle.js': code, '/fixture.css': css });
}, scaled(60_000));

afterAll(() => server?.close());

/** What has focus: a control's `name`, a button's test id, `alert` for the summary, or the tag. */
const focused = (page: Page): Promise<string> =>
  page.evaluate(() => {
    const el = document.activeElement as HTMLElement | null;
    if (el === null || el === document.body) return 'body';
    if (el.getAttribute('role') === 'alert') return 'alert';
    return el.closest('[name]')?.getAttribute('name') ?? el.dataset.testid ?? el.tagName;
  });

/** Hold the next commit in flight; when it fails, `onCommitError` returns `issues`. */
const holdCommit = (
  page: Page,
  issues: readonly { message: string; path: string[] }[]
): Promise<void> =>
  page.evaluate((commitIssues) => {
    Object.assign(globalThis, { commitIssues, holdCommit: true });
  }, issues);

const failCommit = (page: Page): Promise<void> =>
  page.evaluate(() => (globalThis as unknown as { failCommit: () => void }).failCommit());

const calls = (page: Page): Promise<string[]> =>
  page.evaluate(() => (globalThis as unknown as { calls: string[] }).calls);

/** The assertion message for a press: the events the page saw, so a failure shows where it went. */
const trail = (page: Page): Promise<string> =>
  page.evaluate(() => (globalThis as unknown as { trail: string[] }).trail.join('\n'));

/** One press and release of the primary button at the centre `selector` had before the press, as a
 * user aiming at it does. */
async function clickWhereItWas(page: Page, selector: string): Promise<void> {
  const box = await page.locator(selector).boundingBox();
  if (box === null) throw new Error(`${selector} is not rendered`);
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  await page.mouse.down();
  await page.mouse.up();
}

/** Drags a selected text of the page and lets it go. WebKit on macOS then announces the next press with a
 * `pointermove` in place of a `pointerdown` (#1041). */
async function dragText(page: Page, inForm = false): Promise<void> {
  const box = await page.evaluate((within) => {
    const text = Object.assign(document.createElement('p'), { textContent: 'Some text to drag' });
    text.style.cssText = 'font-size:30px;width:fit-content';
    (within ? document.querySelector('#form')! : document.body).append(text);
    getSelection()!.selectAllChildren(text);
    text.scrollIntoView();
    const { x, y } = text.getBoundingClientRect();
    return { x, y };
  }, inForm);
  await page.mouse.move(box.x + 40, box.y + 15);
  await page.mouse.down();
  await page.waitForTimeout(400); // WebKit drags selected text only when the press is held
  await page.mouse.move(box.x + 60, box.y + 5, { steps: 5 });
  await page.mouse.move(box.x + 200, box.y + 5, { steps: 5 });
  await page.mouse.up();
}

describe.each(engines)('sb-declarative-form pointer and focus in %s', (_name, type) => {
  let browser: Browser | undefined;
  let page: Page;

  beforeAll(async () => {
    // Firefox saves what a submitted form held, even when the page prevents the submit, and shares
    // it between contexts: "jane" from one test opens an autocomplete popup over the page in the next.
    browser = await type.launch({ firefoxUserPrefs: { 'browser.formfill.enable': false } });
  }, scaled(60_000));

  afterAll(async () => {
    await page?.close().catch(() => undefined);
    await browser?.close().catch(() => undefined);
  }, scaled(30_000));

  beforeEach(async () => {
    await page?.close().catch(() => undefined);
    page = await browser!.newPage();
    await page.goto(server.url);
    await page.waitForFunction(() => (globalThis as { ready?: boolean }).ready === true);
    await page.waitForSelector('[name="email"] input');
  }, scaled(30_000));

  it('the first click on Submit after typing an invalid email submits the form', async () => {
    await page.click('[name="email"] input');
    await page.keyboard.type('jane');

    await clickWhereItWas(page, '[data-testid="submit"]');

    expect(await calls(page), await trail(page)).toEqual(['submit']);
    expect(await page.getAttribute('[name="email"] input', 'aria-invalid')).toBe('true');
    expect(await page.locator('[role="alert"]').count()).toBe(1);
  });

  it('the first click on Submit after a drag of selected text submits the form', async () => {
    await dragText(page);
    await page.focus('[name="email"] input');
    await page.keyboard.type('jane');

    await clickWhereItWas(page, '[data-testid="submit"]');

    expect(await calls(page), await trail(page)).toEqual(['submit']);
    expect(await page.getAttribute('[name="email"] input', 'aria-invalid')).toBe('true');
  });

  it('a drag of selected text in the form does not hold back the error of a blur', async () => {
    await dragText(page, true);
    await page.focus('[name="email"] input');
    await page.keyboard.type('jane');
    await page.keyboard.press('Tab');
    await page.waitForSelector('[name="email"] input[aria-invalid="true"]', { timeout: 3000 });
  });

  it('the first click on Cancel after typing an invalid email cancels', async () => {
    await page.click('[name="email"] input');
    await page.keyboard.type('jane');

    await clickWhereItWas(page, '[data-testid="cancel"]');

    expect(await calls(page), await trail(page)).toEqual(['cancel']);
    // The blur still validates the field, once the press has ended.
    expect(await page.getAttribute('[name="email"] input', 'aria-invalid')).toBe('true');
  });

  it('the first click on Submit after typing text that is no number submits the form', async () => {
    await page.click('[name="amount"] input');
    await page.keyboard.type('1,5');

    await clickWhereItWas(page, '[data-testid="submit"]');

    expect(await calls(page), await trail(page)).toEqual(['submit']);
    expect(await page.getAttribute('[name="amount"] input', 'aria-invalid')).toBe('true');
  });

  it('a blur from the keyboard still shows the error at once', async () => {
    await page.click('[name="email"] input');
    await page.keyboard.type('jane');

    await page.keyboard.press('Tab');

    expect(await page.getAttribute('[name="email"] input', 'aria-invalid')).toBe('true');
    expect(await calls(page)).toEqual([]);
  });

  it('Enter in a field keeps focus there while the commit is in flight, which takes no typing', async () => {
    await holdCommit(page, [{ message: 'Taken.', path: ['name'] }]);
    await page.click('[name="email"] input');
    await page.keyboard.type('jane@example.com');

    await page.keyboard.press('Enter');
    await page.waitForSelector('[name="email"] input[aria-disabled="true"]');

    expect(await calls(page)).toEqual(['submit', 'commit']);
    expect(await focused(page)).toBe('email');
    await page.keyboard.type('x');
    expect(await page.inputValue('[name="email"] input')).toBe('jane@example.com');

    // The failure names `name`, so focus moves there.
    await failCommit(page);
    await page.waitForSelector('[name="name"] input[aria-invalid="true"]');
    expect(await focused(page)).toBe('name');
    expect(await page.getAttribute('[name="email"] input', 'aria-disabled')).toBeNull();
  });

  it('Enter on Submit keeps focus on Submit, and a failure with no field focuses the summary', async () => {
    await holdCommit(page, []);
    await page.click('[name="email"] input');
    await page.keyboard.type('jane@example.com');
    await page.focus('[data-testid="submit"]');

    await page.keyboard.press('Enter');
    await page.waitForSelector('[data-testid="submit"][aria-disabled="true"]');

    expect(await focused(page)).toBe('submit');
    await failCommit(page);
    await page.waitForSelector('[role="alert"]');
    expect(await focused(page)).toBe('alert');
  });

  it('options refreshed in a new order leave the chosen one shown and committed', async () => {
    type Push = (options: readonly { label: string; value: string }[]) => void;
    const a = { label: 'Alpha', value: 'a' };
    const b = { label: 'Bravo', value: 'b' };
    const select = 'select[name="size"]';
    await page.evaluate(
      (options) => (globalThis as unknown as { mountChoice: Push }).mountChoice(options),
      [a, b]
    );
    // An option picked by the user stops following its `selected` attribute.
    await page.selectOption(select, 'b');
    await page.selectOption(select, 'a');

    await page.evaluate(
      (options) => (globalThis as unknown as { pushOptions: Push }).pushOptions(options),
      [b, a]
    );

    const shown = await page.$eval(select, (node) => {
      const control = node as HTMLSelectElement;
      return {
        entry: new FormData(control.form!).get('size'),
        text: control.selectedOptions[0]?.textContent!.trim(),
        value: control.value,
      };
    });
    await page.click('[data-testid="choose"]');
    const committed = await page.evaluate(
      () => (globalThis as unknown as { committed: unknown }).committed
    );
    expect({ ...shown, committed }).toEqual({
      committed: { size: 'a' },
      entry: 'a',
      text: 'Alpha',
      value: 'a',
    });
  });

  it('a chosen option that is gone leaves nothing shown or committed until it is back', async () => {
    type Options = readonly { label: string; value: string }[];
    const a = { label: 'Alpha', value: 'a' };
    const b = { label: 'Bravo', value: 'b' };
    const select = 'select[name="size"]';
    const configure = (name: 'mountChoice' | 'pushOptions', options: Options): Promise<void> =>
      page.evaluate(
        ([call, next]) =>
          (globalThis as unknown as Record<string, (value: Options) => void>)[call]!(next),
        [name, options] as const
      );
    const state = async () => {
      const shown = await page.$eval(select, (node) => {
        const control = node as HTMLSelectElement;
        return {
          entry: new FormData(control.form!).get('size'),
          index: control.selectedIndex,
          value: control.value,
        };
      });
      await page.click('[data-testid="choose"]');
      const committed = await page.evaluate(
        () => (globalThis as unknown as { committed: unknown }).committed
      );
      return { ...shown, committed };
    };
    await configure('mountChoice', [a, b]);
    await page.selectOption(select, 'b');

    await configure('pushOptions', [a]);
    expect(await state()).toEqual({ committed: { size: '' }, entry: null, index: -1, value: '' });

    await configure('pushOptions', [a, b]);
    expect(await state()).toEqual({ committed: { size: 'b' }, entry: 'b', index: 1, value: 'b' });
  });

  /** What the controls of the read-only form show, and what the page's form would submit. */
  const lockedState = () =>
    page.evaluate(() => {
      const outer = document.getElementById('outer') as HTMLFormElement;
      const inner = document.querySelector('#locked form') as HTMLFormElement;
      return {
        controls: [...new FormData(inner)],
        submitted: JSON.parse(new FormData(outer).get('locked') as string) as unknown,
      };
    });

  const HELD = {
    agree: true,
    count: '3',
    days: ['b'],
    mail: 'none',
    // A select without a choice submits `''`, as its control does.
    missing: '',
    notes: 'Hi',
    size: 'a',
    title: 'Ada',
  };

  /** Try to change every field, by `press` for the controls a press changes. */
  async function tryToEdit(press: (selector: string) => Promise<void>): Promise<void> {
    await press('#locked input[name="agree"]');
    await press('#locked label:has(input[name="agree"]) span');
    await press('#locked input[name="days"][value="a"]');
    await press('#locked input[name="days"][value="b"]');
    for (const selector of [
      '[name="title"] input',
      '[name="mail"] input',
      '[name="count"] input',
      '[name="notes"] textarea',
    ]) {
      await press(`#locked ${selector}`);
      await page.keyboard.type('9');
      // No Backspace: Playwright's WebKit goes back a page for it in any read-only field.
      await page.keyboard.press('Delete');
      await page.keyboard.press('ArrowUp');
      await page.keyboard.press('ArrowDown');
      await page.keyboard.press('PageUp');
    }
    for (const name of ['size', 'missing']) {
      await page.selectOption(`#locked select[name="${name}"]`, 'b');
    }
  }

  const mountLocked = async (): Promise<void> => {
    await page.evaluate(() => (globalThis as unknown as { mountLocked: () => void }).mountLocked());
    await page.waitForSelector('#locked [name="notes"] textarea');
  };

  it('readonly: the keyboard and the pointer change no field, and the values are submitted', async () => {
    await mountLocked();
    const before = await lockedState();
    expect(before.submitted).toEqual(HELD);

    await tryToEdit((selector) => page.click(selector));
    for (const selector of ['input[name="agree"]', 'input[name="days"][value="a"]']) {
      await page.focus(`#locked ${selector}`);
      await page.keyboard.press('Space');
    }
    for (const name of ['size', 'missing']) {
      await page.focus(`#locked select[name="${name}"]`);
      await page.keyboard.press('b');
      await page.keyboard.press('Tab');
    }

    expect(await lockedState()).toEqual(before);

    await page.click('[data-testid="keep"]');
    const committed = await page.evaluate(
      () => (globalThis as unknown as { committed: unknown }).committed
    );
    expect(committed).toEqual(HELD);
    expect(await lockedState()).toEqual(before);
    expect(await page.locator('#locked [aria-invalid="true"]').count()).toBe(0);
    expect(
      await page.evaluate(() =>
        (document.getElementById('outer') as HTMLFormElement).checkValidity()
      )
    ).toBe(true);
  });

  it('readonly: touch changes no field', async () => {
    await page.close();
    const context = await browser!.newContext({ hasTouch: true });
    page = await context.newPage();
    try {
      await page.goto(server.url);
      await page.waitForFunction(() => (globalThis as { ready?: boolean }).ready === true);
      await mountLocked();
      const before = await lockedState();

      await tryToEdit((selector) => page.tap(selector));

      expect(await lockedState()).toEqual(before);
    } finally {
      await context.close();
    }
  });

  it('a form that is no longer readonly takes edits again', async () => {
    await mountLocked();
    await page.click('#locked input[name="agree"]');
    expect((await lockedState()).submitted).toEqual(HELD);
    await page.$eval('#locked', (node) => {
      (node as HTMLElement & { readOnly: boolean }).readOnly = false;
    });

    await page.click('#locked input[name="agree"]');
    await page.fill('#locked [name="title"] input', 'Bo');
    await page.fill('#locked [name="notes"] textarea', 'Yo');
    await page.fill('#locked [name="count"] input', '4');
    await page.selectOption('#locked select[name="size"]', 'b');

    expect((await lockedState()).submitted).toEqual({
      ...HELD,
      agree: false,
      count: '4',
      notes: 'Yo',
      size: 'b',
      title: 'Bo',
    });
    expect(await page.locator('#locked [readonly], #locked [aria-readonly]').count()).toBe(0);
  });
});
