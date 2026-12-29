// @vitest-environment node
//
// The island's plain-CSS override path, observed in Chromium against the checked-in `styles.css`:
// an adopter's unlayered rule on a hook the primitive renders (here the adopter's own class, passed
// through `class`) must beat the primitive's colour in both stylesheet orders, including a colour
// keyed off a state attribute (`data-[highlighted]:bg-accent-soft`, specificity 0-2-0, against the
// adopter's 0-1-0). `styles.entry.css`'s header says why the utilities sit in a cascade layer.
import { readFileSync } from 'node:fs';
import { chromium, type Browser, type Page } from '@playwright/test';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { buttonClass } from './button.js';
import { selectItemClass } from './select.js';
import { servePolicyPage, type PolicyPage } from '../../view/dist/policy-page.test.support.js';
import { scaledTimeout as scaled } from './timeout-scale.test.support.js';

const island = readFileSync(new URL('../styles.css', import.meta.url), 'utf8');
const ADOPTER_COLOUR = 'rgb(1, 2, 3)';
const adopter = `.brand-cta, .brand-item { background-color: ${ADOPTER_COLOUR}; }`;

let browser: Browser | undefined;
let page: Page;
let server: PolicyPage;

beforeAll(async () => {
  server = await servePolicyPage({});
  browser = await chromium.launch();
  page = await browser.newPage();
}, scaled(60_000));

afterAll(async () => {
  await page?.close().catch(() => undefined);
  await browser?.close().catch(() => undefined);
  await server?.close();
}, scaled(30_000));

/** Load the island and the adopter sheet in the given order, then the two primitives. */
async function load(order: 'adopter first' | 'island first'): Promise<void> {
  await page.goto(
    server.add(
      '<!doctype html><html data-theme="light"><head></head><body>' +
        `<button id="cta" class="${buttonClass({ class: 'brand-cta' })}">Save</button>` +
        `<div id="item" data-highlighted class="${selectItemClass({ class: 'brand-item' })}">Apple</div>` +
        '</body></html>',
      order === 'island first' ? [island, adopter] : [adopter, island]
    )
  );
}

// The primitives carry `transition-colors`, so a colour read straight after a style change is the
// start of a transition; finishing the running CSS transitions reads the value they settle on.
const background = (selector: string): Promise<string> =>
  page.$eval(selector, (el) => {
    for (const animation of el.getAnimations()) {
      if ('transitionProperty' in animation) animation.finish();
    }
    return getComputedStyle(el).backgroundColor;
  });

describe('styles.css: an unlayered adopter rule beats a primitive colour in Chromium', () => {
  it.each(['island first', 'adopter first'] as const)('with the %s', async (order) => {
    await load(order);
    expect(await background('#cta')).toBe(ADOPTER_COLOUR);
    expect(await background('#item')).toBe(ADOPTER_COLOUR);
  });

  it('the primitives keep their own colour without the adopter rule', async () => {
    await page.goto(
      server.add(
        '<!doctype html><html data-theme="light"><head></head><body>' +
          `<button id="cta" class="${buttonClass()}">Save</button>` +
          `<div id="item" data-highlighted class="${selectItemClass()}">Apple</div>` +
          '</body></html>',
        [island]
      )
    );
    for (const selector of ['#cta', '#item']) {
      const colour = await background(selector);
      expect(colour).not.toBe(ADOPTER_COLOUR);
      expect(colour).not.toBe('rgba(0, 0, 0, 0)');
    }
  });
});
