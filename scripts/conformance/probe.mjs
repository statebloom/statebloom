#!/usr/bin/env node
// Measures, in headless Chromium against the built gallery, what a reviewer needs to answer the
// criteria of criteria.mjs that axe cannot decide. It prints facts and decides nothing: a reviewer reads
// them beside the component's source and writes the verdict into the record.
//
//   node scripts/conformance/probe.mjs [--section <id>[,<id>...]]      JSON on stdout
//
// Build first: pnpm --filter gallery... run build. Per section it reports:
//   tree        the accessibility tree of the demo (1.3.1, 1.3.2, 4.1.2)
//   stops       each Tab stop: name, visible text, position, whether something covers it, and what
//               focusing it changed (2.4.3, 2.4.11, 2.5.3, 3.2.1)
//   fields      autocomplete, required and invalid state, description text (1.3.5, 3.3.1, 3.3.2)
//   contrast    per theme, the lowest ratio of each control's edge or fill to what is behind it (1.4.11)
//   animations  what moves, with and without a reduced motion preference (2.2.2, 2.3.1)
//   images      raster or vector content (1.1.1, 1.4.5)
//   pressed     controls that act when the pointer goes down, before it is released (2.5.2)
//   letters     whether single letters typed with nothing focused change the page (2.1.4)
//   overlays    for each `data-gallery-open` trigger, the tree of what it opens
import { chromium } from '@playwright/test';
import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { dirname, extname, join, normalize, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseCliArgsOrExit } from '../lib/cli-args.mjs';
import { sectionIds } from './records.mjs';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '../..');
const DIST = join(ROOT, 'examples/gallery/dist');
const THEMES = [
  'light',
  'dark',
  'high-contrast',
  'dark-high-contrast',
  'latte',
  'frappe',
  'macchiato',
  'mocha',
];
const TYPES = { '.css': 'text/css', '.html': 'text/html', '.js': 'text/javascript' };
const USAGE = 'Usage: node scripts/conformance/probe.mjs [--section <id>[,<id>...]]';

/* oxlint-disable no-undef -- these functions run inside the page */
const inPage = {
  helpers: () => {
    const clean = (text) => (text ?? '').replaceAll(/\s+/g, ' ').trim();
    const textOf = (ids) =>
      clean(
        (ids ?? '')
          .split(/\s+/)
          .filter(Boolean)
          .map((id) => document.getElementById(id)?.textContent)
          .join(' ')
      );
    const name = (el) =>
      textOf(el.getAttribute('aria-labelledby')) ||
      clean(el.getAttribute('aria-label')) ||
      clean([...(el.labels ?? [])].map((label) => label.textContent).join(' ')) ||
      clean(el.textContent);
    window.probe = { clean, name, textOf };
  },
  stop: () => {
    const el = document.activeElement;
    if (!el || !el.closest('.gallery-demo')) return null;
    const box = el.getBoundingClientRect();
    const at = document.elementFromPoint(box.x + box.width / 2, box.y + box.height / 2);
    return {
      covered: !(at && (el.contains(at) || at.contains(el) || at.closest('label')?.control === el)),
      name: probe.name(el),
      role: el.getAttribute('role') ?? el.type ?? el.localName,
      text: probe.clean(el.innerText),
      x: Math.round(box.x),
      y: Math.round(box.y + scrollY),
    };
  },
  fields: () =>
    [
      ...document.querySelectorAll('.gallery-demo :is(input, select, textarea, [role=combobox])'),
    ].map((el) => ({
      autocomplete: el.getAttribute('autocomplete'),
      describedBy: probe.textOf(el.getAttribute('aria-describedby')),
      invalid: el.getAttribute('aria-invalid'),
      name: probe.name(el),
      placeholder: el.getAttribute('placeholder'),
      required: el.required === true || el.getAttribute('aria-required') === 'true',
      type: el.type ?? el.localName,
    })),
  focused: () => probe.name(document.activeElement).slice(0, 80),
  nameOf: (el) => probe.name(el),
  images: () =>
    [...document.querySelectorAll('.gallery-demo :is(img, svg, canvas, [role=img])')].map((el) => ({
      hidden: el.closest('[aria-hidden=true]') !== null,
      name: el.getAttribute('alt') ?? probe.name(el),
      tag: el.localName,
    })),
  animations: () =>
    document.getAnimations().map((animation) => ({
      duration: animation.effect.getTiming().duration,
      iterations: String(animation.effect.getTiming().iterations),
      name: animation.animationName ?? animation.transitionProperty ?? 'script',
      target: animation.effect.target?.className.toString().slice(0, 60),
    })),
  /** The strongest contrast between a control's visible parts and the colour behind it. */
  contrast: () => {
    const context = document.createElement('canvas').getContext('2d', { willReadFrequently: true });
    const rgba = (colour) => {
      context.clearRect(0, 0, 1, 1);
      context.fillStyle = colour;
      context.fillRect(0, 0, 1, 1);
      const [r, g, b, a] = context.getImageData(0, 0, 1, 1).data;
      return [r, g, b, a / 255];
    };
    const over = ([r, g, b, a], [x, y, z]) => [
      r * a + x * (1 - a),
      g * a + y * (1 - a),
      b * a + z * (1 - a),
      1,
    ];
    const behind = (el) => {
      const layers = [];
      for (let at = el; at; at = at.parentElement)
        layers.push(rgba(getComputedStyle(at).backgroundColor));
      return layers.reduceRight((below, layer) => over(layer, below), [255, 255, 255, 1]);
    };
    const luminance = (colour) => {
      const [r, g, b] = colour.map((part) => {
        const value = part / 255;
        return value <= 0.04045 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4;
      });
      return 0.2126 * r + 0.7152 * g + 0.0722 * b;
    };
    const ratio = (a, b) => {
      const [high, low] = [luminance(a), luminance(b)].toSorted((x, y) => y - x);
      return (high + 0.05) / (low + 0.05);
    };
    const CONTROLS =
      'button, input, select, textarea, [role=checkbox], [role=switch], [role=slider], [role=radio], [role=combobox], [role=separator], [role=progressbar], [data-dp-trigger]';
    return [...document.querySelectorAll(`.gallery-demo :is(${CONTROLS})`)]
      .filter(
        (el) =>
          el.checkVisibility() && !el.disabled && !el.closest('[aria-disabled=true], [disabled]')
      )
      .map((el) => {
        const style = getComputedStyle(el);
        const outside = behind(el.parentElement);
        const parts = [ratio(behind(el), outside)];
        if (Number.parseFloat(style.borderTopWidth) > 0 && style.borderTopStyle !== 'none') {
          parts.push(ratio(over(rgba(style.borderTopColor), outside), outside));
        }
        return {
          name: probe.name(el).slice(0, 40),
          ratio: Math.round(Math.max(...parts) * 100) / 100,
          role: el.getAttribute('role') ?? el.type ?? el.localName,
          text: probe.clean(el.innerText) !== '',
        };
      });
  },
  html: () => document.querySelector('.gallery-demo').innerHTML + document.body.children.length,
};
/* oxlint-enable no-undef */

async function serve() {
  const server = createServer(async (request, response) => {
    const { pathname } = new URL(request.url ?? '/', 'http://localhost');
    const file = normalize(join(DIST, pathname));
    try {
      if (!file.startsWith(DIST + sep)) throw new Error('outside');
      const body = await readFile(file);
      response.writeHead(200, {
        'content-type': TYPES[extname(file)] ?? 'application/octet-stream',
      });
      response.end(body);
    } catch {
      response.writeHead(404).end();
    }
  });
  await new Promise((resolve) => {
    server.listen(0, '127.0.0.1', resolve);
  });
  return server;
}

async function probeSection(browser, base, id) {
  const open = async (theme = 'light', reducedMotion = 'no-preference') => {
    const page = await browser.newPage({ reducedMotion, viewport: { height: 900, width: 1280 } });
    await page.goto(`${base}/index.html?theme=${theme}&section=${id}`);
    await page.waitForTimeout(150);
    await page.evaluate(inPage.helpers);
    return page;
  };
  const facts = { section: id };
  const page = await open();
  facts.tree = await page.locator('.gallery-demo').ariaSnapshot();
  facts.fields = await page.evaluate(inPage.fields);
  facts.images = await page.evaluate(inPage.images);
  facts.animations = { normal: await page.evaluate(inPage.animations) };

  const before = await page.evaluate(inPage.html);
  await page.keyboard.type('abcdefghijklmnopqrstuvwxyz0123456789/?');
  facts.letters = (await page.evaluate(inPage.html)) === before ? 'no effect' : 'changed the page';

  facts.stops = [];
  for (let press = 0; press < 60; press += 1) {
    await page.keyboard.press('Tab');
    const stop = await page.evaluate(inPage.stop);
    if (stop === null) {
      if (facts.stops.length > 0) break;
      continue;
    }
    facts.stops.push({
      ...stop,
      url: new URL(page.url()).hash,
      pages: page.context().pages().length,
    });
  }

  facts.pressed = [];
  const controls = page.locator(
    '.gallery-demo :is(button, a, [role=checkbox], [role=switch], [role=tab], sb-toggle, sb-radio, sb-select-trigger)'
  );
  const total = Math.min(await controls.count(), 25);
  for (let index = 0; index < total; index += 1) {
    const control = controls.nth(index);
    if (!(await control.isVisible())) continue;
    const box = await control.boundingBox();
    if (box === null) continue;
    const state = () =>
      control.evaluate((el) =>
        ['aria-expanded', 'aria-checked', 'aria-pressed', 'aria-selected']
          .map((attribute) => el.getAttribute(attribute))
          .join()
      );
    const was = await state();
    await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
    await page.mouse.down();
    await page.waitForTimeout(30);
    if ((await state()) !== was) facts.pressed.push(await control.innerText());
    await page.mouse.move(2, 890);
    await page.mouse.up();
  }
  await page.close();

  facts.overlays = [];
  const first = await open();
  const triggers = await first.locator('[data-gallery-open]').count();
  await first.close();
  for (let index = 0; index < triggers; index += 1) {
    const fresh = await open();
    const trigger = fresh.locator('[data-gallery-open]').nth(index);
    if (await trigger.isVisible()) {
      const how = await trigger.getAttribute('data-gallery-open');
      await trigger.focus();
      if (how === 'contextmenu') await fresh.keyboard.press('Shift+F10');
      else if (how === 'ArrowDown') await fresh.keyboard.press('ArrowDown');
      else if (how === '') await fresh.keyboard.press('Enter');
      await fresh.waitForTimeout(250);
      facts.overlays.push({
        focus: await fresh.evaluate(inPage.focused),
        tree: await fresh.locator('body').ariaSnapshot(),
        trigger: await trigger.evaluate(inPage.nameOf),
      });
    }
    await fresh.close();
  }

  const still = await open('light', 'reduce');
  facts.animations.reduced = await still.evaluate(inPage.animations);
  await still.close();

  facts.contrast = {};
  for (const theme of THEMES) {
    const themed = await open(theme);
    const controlsOf = await themed.evaluate(inPage.contrast);
    facts.contrast[theme] = controlsOf.filter(({ ratio }) => ratio < 3);
    await themed.close();
  }
  return facts;
}

const { values } = parseCliArgsOrExit({ section: { type: 'string' } }, { usage: USAGE });
const known = sectionIds(ROOT);
const wanted = values.section?.split(',') ?? known;
const unknown = wanted.filter((id) => !known.includes(id));
if (unknown.length > 0) {
  console.error(`Unknown section ${unknown.join(', ')}.\n${USAGE}`);
  process.exit(2);
}
const server = await serve();
const browser = await chromium.launch();
try {
  const base = `http://127.0.0.1:${server.address().port}`;
  const sections = [];
  for (const id of wanted) sections.push(await probeSection(browser, base, id));
  console.log(JSON.stringify({ browser: browser.version(), sections }, null, 1));
} finally {
  await browser.close();
  server.closeAllConnections();
  server.close();
}
