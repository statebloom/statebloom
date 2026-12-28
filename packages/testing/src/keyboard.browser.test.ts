// @vitest-environment node
//
// The keyboard helpers against real Chromium tab order: happy-dom moves no focus on Tab, so only a
// browser shows what these report. Each test loads its own fixture page.
import { chromium, type Browser, type Page } from '@playwright/test';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';

import { expectFocusContained, expectTabWalk, focusedStop, tabWalk } from './keyboard.js';

const STYLE = `<style>
  button { display: block; margin: 8px; }
  button:focus { outline: none; }
  button.ring:focus-visible { box-shadow: 0 0 0 2px blue; }
  button.outlined:focus-visible { outline: 2px solid blue; }
</style>`;

let browser: Browser;
let page: Page;

beforeAll(async () => {
  browser = await chromium.launch();
}, 60_000);

// Closing Chromium can outlast the shared 10 s hook limit on a loaded machine, as launching it can.
afterAll(async () => {
  await browser?.close();
}, 60_000);

beforeEach(async () => {
  page = await browser.newPage({ viewport: { width: 800, height: 600 } });
});

afterEach(async () => {
  await page?.close();
});

describe('tabWalk', () => {
  it('lists every stop once, in order, and finds nothing wrong on a clean page', async () => {
    await page.setContent(`${STYLE}<main id="main">
      <button class="ring">One</button><button class="outlined">Two</button>
      <button class="ring">Three</button></main>`);
    const stops = await expectTabWalk(page, { group: 'main' });
    expect(stops.map((stop) => stop.label)).toEqual([
      'button "One"',
      'button "Two"',
      'button "Three"',
    ]);
    expect(stops.map((stop) => [stop.group, stop.outline, stop.indicator])).toEqual([
      ['main', false, true],
      ['main', true, true],
      ['main', false, true],
    ]);
  });

  it('reports a stop that shows no focus, one outside the viewport, and a second stop in a composite', async () => {
    await page.setContent(`${STYLE}
      <button class="ring">Visible</button>
      <button>Plain</button>
      <button class="ring" style="position: absolute; left: -9999px">Offscreen</button>
      <div role="listbox" aria-label="Fruit">
        <button class="ring" role="option">Apple</button>
        <button class="ring" role="option">Pear</button>
      </div>`);
    const { stops, problems } = await tabWalk(page);
    expect(stops).toHaveLength(5);
    expect(problems.map((problem) => [problem.kind, problem.stop?.label])).toEqual([
      ['indicator', 'button "Plain"'],
      ['viewport', 'button "Offscreen"'],
      ['composite', 'button[role=option] "Pear"'],
    ]);
  });

  it('ends with no stops and no problems on a page with nothing to focus', async () => {
    await page.setContent(`<main><h1>Nothing to focus</h1><p>Text only.</p></main>`);
    await page.evaluate(
      `addEventListener('keydown', () => { window.presses = (window.presses ?? 0) + 1; })`
    );
    expect(await tabWalk(page)).toEqual({ problems: [], stops: [] });
    expect(await page.evaluate('window.presses')).toBe(2);
    expect(await expectTabWalk(page)).toEqual([]);
  });

  it('walks a page whose first press leaves focus on <body>', async () => {
    await page.setContent(`${STYLE}<button class="ring">One</button><button class="ring">Two</button>
      <script>
        addEventListener('keydown', (event) => event.preventDefault(), { once: true });
      </script>`);
    const stops = await expectTabWalk(page);
    expect(stops.map((stop) => stop.label)).toEqual(['button "One"', 'button "Two"']);
  });

  it('with indicator "outline", accepts only an outline', async () => {
    await page.setContent(
      `${STYLE}<button class="ring">Ring</button><button class="outlined">Outline</button>`
    );
    const { problems } = await tabWalk(page, { indicator: 'outline' });
    expect(problems.map((problem) => [problem.kind, problem.stop?.label])).toEqual([
      ['indicator', 'button "Ring"'],
    ]);
  });

  it('reports focus that falls to <body> before the end of the page', async () => {
    await page.setContent(`${STYLE}
      <button class="ring">First</button>
      <button class="ring" id="drop">Drop</button>
      <button class="ring">Last</button>
      <script>
        document.getElementById('drop').addEventListener('keydown', (event) => {
          if (event.key !== 'Tab') return;
          event.preventDefault();
          event.target.blur();
        });
      </script>`);
    const { stops, problems } = await tabWalk(page);
    expect(stops.map((stop) => stop.label)).toEqual([
      'button "First"',
      'button#drop "Drop"',
      'button "Last"',
    ]);
    expect(problems.map((problem) => [problem.kind, problem.stop?.label])).toEqual([
      ['body', 'button#drop "Drop"'],
    ]);
  });

  // WebKit reveals a focused text field a frame after the key press. Real frame timing races the
  // inspection, so the page reveals the field on the second animation frame requested after its
  // focus: deterministic in any engine, and hidden still after zero or one frame of waiting.
  it('measures a stop after it has settled, two animation frames after the press', async () => {
    await page.setContent(`${STYLE}
      <style>input:focus-visible { outline: 2px solid blue; }</style>
      <button class="ring">First</button>
      <input id="late" aria-label="Late" style="position: absolute; left: -9999px">
      <button class="ring">Last</button>
      <script>
        const field = document.getElementById('late');
        const frame = window.requestAnimationFrame.bind(window);
        let frames = null;
        field.addEventListener('focus', () => { frames = 0; });
        window.requestAnimationFrame = (callback) => frame((time) => {
          if (frames !== null && ++frames === 2) field.style.left = '0';
          callback(time);
        });
      </script>`);
    const { stops, problems } = await tabWalk(page);
    expect(stops).toHaveLength(3);
    expect(problems).toEqual([]);
  });

  // Firefox starts a Tab from <body> at the caret a text field left behind. This suite launches
  // Chromium, so the page plays the end of a Firefox page itself: Tab after the last stop drops to
  // <body>, and from there goes back to the field while a selection is left, else to the top.
  it('clears a leftover caret at <body>, so the next Tab starts from the top', async () => {
    const html = `${STYLE}
      <style>input:focus-visible { outline: 2px solid blue; }</style>
      <button class="ring" id="first">First</button>
      <span id="caret"><input id="name" aria-label="Name"></span>
      <button class="ring" id="last">Last</button>
      <script>
        const field = document.getElementById('name');
        field.addEventListener('blur', () => {
          getSelection().collapse(document.getElementById('caret'), 0);
        });
        document.addEventListener('keydown', (event) => {
          if (event.key !== 'Tab') return;
          if (document.activeElement.id === 'last') {
            event.preventDefault();
            document.activeElement.blur();
          } else if (document.activeElement === document.body) {
            event.preventDefault();
            (getSelection().rangeCount > 0 ? field : document.getElementById('first')).focus();
          }
        });
      </script>`;
    // By hand, clearing nothing: the fourth press reaches <body> and the fifth restarts at the field.
    await page.setContent(html);
    for (let press = 0; press < 4; press += 1) await page.keyboard.press('Tab');
    expect(await focusedStop(page)).toBeNull();
    await page.keyboard.press('Tab');
    expect((await focusedStop(page))?.label).toBe('input#name "Name"');

    // A new window for the walk: setContent alone keeps the script globals and the selection.
    await page.goto('about:blank');
    await page.setContent(html);
    const { stops, problems } = await tabWalk(page);
    expect(stops.map((stop) => stop.label)).toEqual([
      'button#first "First"',
      'input#name "Name"',
      'button#last "Last"',
    ]);
    expect(problems).toEqual([]);
  });

  it('reports a trap: Tab sent back to an earlier stop', async () => {
    await page.setContent(`${STYLE}
      <button class="ring">First</button>
      <button class="ring" id="back">Second</button>
      <button class="ring" id="trap">Third</button>
      <button class="ring">Never reached</button>
      <script>
        document.getElementById('trap').addEventListener('keydown', (event) => {
          if (event.key !== 'Tab') return;
          event.preventDefault();
          document.getElementById('back').focus();
        });
      </script>`);
    await expect(expectTabWalk(page)).rejects.toThrow(
      /trap: button#back "Second": Tab came back to stop 2 after stop 3/
    );
  });

  const four = `${STYLE}
    <button class="ring" id="a">A</button><button class="ring" id="b">B</button>
    <button class="ring" id="c">C</button><button class="ring" id="d">D</button>`;
  const labels = (ids: string): string[] =>
    [...ids].map((id) => `button#${id} "${id.toUpperCase()}"`);

  it('walks a clean page from a focused element, which is the last stop', async () => {
    await page.setContent(four);
    await page.focus('#b');
    const stops = await expectTabWalk(page);
    expect(stops.map((stop) => stop.label)).toEqual(labels('cdab'));
  });

  it('walks back from a focused element with Shift+Tab', async () => {
    await page.setContent(four);
    await page.focus('#c');
    const stops = await expectTabWalk(page, { key: 'Shift+Tab' });
    expect(stops.map((stop) => stop.label)).toEqual(labels('badc'));
  });

  it('reports focus that falls to <body> on a walk from a focused element', async () => {
    await page.setContent(`${four}<script>
      document.getElementById('c').addEventListener('keydown', (event) => {
        event.preventDefault();
        event.target.blur();
      });
    </script>`);
    await page.focus('#a');
    const { problems } = await tabWalk(page);
    expect(problems.map((problem) => [problem.kind, problem.stop?.label])).toEqual([
      ['body', 'button#c "C"'],
    ]);
  });

  it('names the stop a trap came back to on a walk from a focused element', async () => {
    await page.setContent(`${four}<button class="ring" id="e">E</button><script>
      document.getElementById('d').addEventListener('keydown', (event) => {
        event.preventDefault();
        document.getElementById('c').focus();
      });
    </script>`);
    await page.focus('#a');
    const { problems } = await tabWalk(page);
    expect(problems.map((problem) => [problem.kind, problem.stop?.label, problem.message])).toEqual(
      [['trap', 'button#c "C"', 'Tab came back to stop 2 after stop 3, before the end of the page']]
    );
  });
});

describe('expectFocusContained', () => {
  const dialog = (wrap: boolean): string => `${STYLE}
    <button class="ring">Outside before</button>
    <div id="box">
      <button class="ring" id="a">A</button><button class="ring" id="b">B</button>
    </div>
    <button class="ring">Outside after</button>
    <script>
      if (${wrap}) {
        document.getElementById('b').addEventListener('keydown', (event) => {
          if (event.key !== 'Tab' || event.shiftKey) return;
          event.preventDefault();
          document.getElementById('a').focus();
        });
      }
    </script>`;

  it('resolves with one full cycle when Tab wraps inside the container', async () => {
    await page.setContent(dialog(true));
    await page.focus('#a');
    const stops = await expectFocusContained(page, '#box');
    expect(stops.map((stop) => stop.label)).toEqual(['button#a "A"', 'button#b "B"']);
  });

  it('throws when Tab moves focus out of the container', async () => {
    await page.setContent(dialog(false));
    await page.focus('#a');
    await expect(expectFocusContained(page, '#box')).rejects.toThrow(
      'after 2 press(es) of Tab focus left #box: it is on button "Outside after"'
    );
  });

  it('throws when focus does not start inside the container', async () => {
    await page.setContent(dialog(true));
    await expect(expectFocusContained(page, '#box')).rejects.toThrow(
      'focus is not inside #box to begin with: it is on <body>'
    );
  });
});

describe('focusedStop', () => {
  // The shape of `<sb-select-trigger>` with an option chosen: the author's placeholder is in no slot
  // and the chosen label is a text node of the shadow root.
  it('names an element by the text that shows, also from shadow roots inside it', async () => {
    await page.setContent(`<div id="trigger" tabindex="0" role="combobox"><b>Size: </b>Choose…</div>
      <button id="buy">Buy <x-name>unused</x-name></button><script>
      const trigger = document.getElementById('trigger');
      const root = trigger.attachShadow({ mode: 'open', slotAssignment: 'manual' });
      const before = document.createElement('slot');
      root.append(before, 'Large');
      before.assign(trigger.firstElementChild);
      document.querySelector('x-name').attachShadow({ mode: 'open' }).innerHTML =
        '<style>b { color: red }</style><b><slot name="none">now</slot></b>';
    </script>`);
    await page.keyboard.press('Tab');
    expect((await focusedStop(page))?.label).toBe('div#trigger[role=combobox] "Size: Large"');
    await page.keyboard.press('Tab');
    expect((await focusedStop(page))?.label).toBe('button#buy "Buy now"');
  });
  it('describes the focused element through a shadow root, and null on <body>', async () => {
    await page.setContent(`<div id="host"></div><script>
      const root = document.getElementById('host').attachShadow({ mode: 'open' });
      root.innerHTML = '<button aria-label="Inner">x</button>';
    </script>`);
    expect(await focusedStop(page)).toBeNull();
    await page.evaluate(() =>
      document.getElementById('host')?.shadowRoot?.querySelector('button')?.focus()
    );
    expect((await focusedStop(page))?.label).toBe('button "Inner"');
  });
});
