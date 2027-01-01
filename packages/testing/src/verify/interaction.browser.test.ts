// @vitest-environment node
//
// The interaction checks of `statebloom-verify --browser` against real focus in Chromium. Each fixture is a page
// with one overlay that behaves, or with one mistake planted in it.
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { chromium, type Browser } from '@playwright/test';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { exercisePage } from './interaction.js';

// axe-core comes with the Playwright integration that the workspace depends on.
const { resolve } = createRequire(createRequire(import.meta.url).resolve('@axe-core/playwright'));
const AXE = readFileSync(resolve('axe-core/axe.min.js'), 'utf8');

let browser: Browser;

beforeAll(async () => {
  browser = await chromium.launch();
}, 60_000);

afterAll(async () => {
  await browser?.close();
}, 60_000);

const exercise = (body: string, options: { axe?: string; deadline?: number } = {}) =>
  exercisePage({
    axe: options.axe,
    deadline: options.deadline ?? Date.now() + 60_000,
    open: async () => {
      const page = await browser.newPage();
      await page.setContent(
        `<!doctype html><html lang="en"><title>t</title><body><main>${body}</main></body></html>`
      );
      return page;
    },
    path: '/',
  });

/** A button that opens a dialog. `script` runs with `open`, `box` and `close`. */
const dialogPage = (script: string, inner = '<button id="ok">Close</button>') => `
  <button id="open">Rename</button><button>Other</button>
  <div id="box" role="dialog" aria-label="Rename file" hidden>${inner}</div>
  <script>
    const open = document.getElementById('open');
    const box = document.getElementById('box');
    const close = () => { box.hidden = true; };
    ${script}
  </script>`;

const GOOD = `
  open.onclick = () => { box.hidden = false; box.querySelector('button').focus(); };
  document.onkeydown = (event) => { if (event.key === 'Escape') { close(); open.focus(); } };`;

describe('exercisePage', () => {
  it('walks the page and opens what a button opens, and reports both', async () => {
    const result = await exercise(dialogPage(GOOD));
    expect(result.findings).toEqual([]);
    expect(result.skipped).toEqual([]);
    expect(result.walked).toBe(true);
    expect(result.notes).toEqual([
      '/: Tab and Shift+Tab went through 2 stops, and focus showed on each',
      '/: dialog "Rename file", opened from button#open "Rename": focus moved in, Escape closed it and focus came back',
    ]);
  });

  it.each([
    [
      'focus that stays outside',
      `open.onclick = () => { box.hidden = false; };
       document.onkeydown = (event) => { if (event.key === 'Escape') close(); };`,
      'focus is on the trigger while it is open',
    ],
    [
      'a close that drops focus to <body>',
      `open.onclick = () => { box.hidden = false; box.querySelector('button').focus(); };
       document.onkeydown = (event) => { if (event.key === 'Escape') close(); };`,
      'focus falls to <body> when Escape closes it',
    ],
    [
      'an Escape that does nothing',
      `open.onclick = () => { box.hidden = false; box.querySelector('button').focus(); };`,
      'Escape does not close it',
    ],
  ])('fails on %s', async (_, script, message) => {
    const { findings, notes } = await exercise(dialogPage(script));
    expect(findings.map((finding) => finding.message)).toEqual([
      `/: dialog "Rename file", opened from button#open "Rename": ${message}`,
    ]);
    expect(findings[0]).toMatchObject({ fix: expect.any(String), selector: '#open' });
    expect(notes.some((note) => note.includes('dialog'))).toBe(false);
  });

  it.each([
    ['the first', '<button id="held">Held</button><button>Next</button><button>Last</button>'],
    ['a later', '<button>First</button><button id="held">Held</button><button>Last</button>'],
  ])('fails on %s stop that keeps the focus', async (_, buttons) => {
    const { findings } = await exercise(`${buttons}
      <script>document.getElementById('held').onkeydown = (event) => {
        if (event.key === 'Tab') event.preventDefault();
      };</script>`);
    expect(findings.length).toBeGreaterThan(0);
    expect(findings[0]?.message).toContain('button#held "Held"');
  });

  it('scans an overlay while it is open', async () => {
    const { findings } = await exercise(
      dialogPage(GOOD, '<button aria-label="Close">x</button><input />'),
      { axe: AXE }
    );
    expect(findings).toMatchObject([
      { message: expect.stringContaining('axe label'), rule: 'label' },
    ]);
  });

  it('scans an overlay that fades in once it shows in full', async () => {
    const { findings } = await exercise(
      dialogPage(
        `${GOOD.replace(
          'box.hidden = false;',
          'box.hidden = false; box.animate({ opacity: [0.1, 0.1] }, 600);'
        )}`,
        '<p>Name the file</p><button>Close</button>'
      ),
      { axe: AXE }
    );
    expect(findings).toEqual([]);
  });

  it('accepts a listbox that leaves focus on its combobox', async () => {
    const result = await exercise(`
      <input role="combobox" aria-label="Fruit" aria-expanded="false" aria-controls="list" />
      <ul id="list" role="listbox" aria-label="Fruit" hidden><li role="option">Apple</li></ul>
      <script>
        const list = document.getElementById('list');
        document.querySelector('input').onkeydown = ({ key }) => {
          if (key === 'ArrowDown') list.hidden = false;
          if (key === 'Escape') list.hidden = true;
        };
      </script>`);
    expect(result.findings).toEqual([]);
    expect(result.notes.join()).toContain('listbox "Fruit", opened from input[role=combobox]');
  });

  it('names what it could not open, did not press, or found inside an overlay', async () => {
    const dead = await exercise('<button aria-haspopup="menu">Actions</button>');
    expect(dead.skipped).toEqual([
      '/: button "Actions" says that it opens something, and Enter opened nothing',
    ]);
    const form = await exercise('<form><button>Send</button></form>');
    expect(form.skipped).toEqual(['/: button "Send" was not pressed, since it submits a form']);
    const nested = await exercise(
      dialogPage(GOOD, '<button>Close</button><button aria-haspopup="menu">More</button>')
    );
    expect(nested.findings).toEqual([]);
    expect(nested.skipped).toEqual(['/: button "More" in dialog "Rename file" was not opened']);
    const late = await exercise(dialogPage(GOOD), { deadline: 0 });
    expect(late.skipped).toEqual([
      '/: the last 2 Tab stops were not pressed, since the time was up',
    ]);
  });

  it('does not take a message or a tooltip for an overlay', async () => {
    const result = await exercise(`
      <button id="save">Save</button><div id="toast" role="status" popover="manual"></div>
      <script>document.getElementById('save').onclick = () => {
        toast.textContent = 'Saved'; toast.showPopover();
      };</script>`);
    expect(result.findings).toEqual([]);
    expect(result.skipped).toEqual([]);
  });
});
