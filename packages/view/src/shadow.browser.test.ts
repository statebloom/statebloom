// @vitest-environment node
//
// `shadow: shadowRoot()` on a page of its own, in the three engines: under `PAGE_POLICY`, over a
// declarative shadow root the server sent, and what an ARIA reference does at the boundary (ADR-0017,
// profile 4). Chromium hands out its accessibility tree over CDP; Firefox and WebKit hand theirs to no
// test, so there the references themselves are read.
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium, firefox, webkit, type Browser, type Page } from '@playwright/test';
import { build } from 'vite';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { servePolicyPage, type PolicyPage } from './policy-page.test.support.js';
import { scaledTimeout as scaled } from './timeout-scale.test.support.js';

const here = dirname(fileURLToPath(import.meta.url));

/** One classic script, so that a page can define the elements before its body is parsed. */
async function bundle(): Promise<string> {
  const result = await build({
    configFile: false,
    envFile: false,
    logLevel: 'silent',
    // Lit's development build logs a banner on every page.
    resolve: { conditions: ['browser', 'module', 'import', 'default'] },
    root: here,
    build: {
      write: false,
      target: 'esnext',
      minify: false,
      rollupOptions: {
        input: resolve(here, 'shadow.test.support.ts'),
        output: { format: 'iife' },
      },
    },
  });
  const chunk = (Array.isArray(result) ? result : [result])
    .flatMap((r) => ('output' in r ? r.output : []))
    .find((o) => o.type === 'chunk' && o.isEntry);
  if (chunk?.type !== 'chunk') throw new Error('vite produced no chunk');
  return chunk.code;
}

const SCRIPT = '<script src="/bundle.js"></script>';
const BODY = `
<x-panel id="served"><template shadowrootmode="open"><b>From the server</b><slot></slot></template>
<p id="child">Child</p></x-panel>
<x-panel id="plain"><p>Child</p></x-panel>
<label id="outside" for="host">Outside</label>
<x-names id="host"><label slot="field" for="own">Own</label><input slot="field" id="own"></x-names>
<button id="opener">Open</button>`;

let served: PolicyPage;

beforeAll(async () => {
  const head = '<!doctype html><meta charset="utf-8"><title>shadow</title>';
  served = await servePolicyPage({
    '/bundle.js': await bundle(),
    '/early': `${head}${SCRIPT}<body>${BODY}`,
    '/late': `${head}<body>${BODY}${SCRIPT}`,
  });
}, scaled(60_000));

// Fails when a page broke the policy.
afterAll(async () => {
  await served?.close();
});

const requested = process.env['STATEBLOOM_ENGINES']?.split(',').map((engine) => engine.trim());
const engines = Object.entries({ chromium, firefox, webkit }).filter(
  ([engine]) => requested?.includes(engine) ?? true
);

describe.each(engines)('a view with a shadow root in %s', (engine, type) => {
  let browser: Browser | undefined;
  let page: Page;
  let problems: string[];

  beforeAll(async () => {
    browser = await type.launch();
  }, scaled(60_000));
  afterAll(async () => {
    await browser?.close().catch(() => undefined);
  }, scaled(30_000));
  beforeEach(async () => {
    problems = [];
    page = await browser!.newPage();
    page.on('pageerror', (error) => problems.push(String(error)));
    page.on('console', (message) => {
      if (['error', 'warning'].includes(message.type())) problems.push(message.text());
    });
  });
  afterEach(async () => {
    await page.close();
  });

  const panels = (): Promise<unknown[]> =>
    page.evaluate(() =>
      ['served', 'plain'].map((id) => {
        const host = document.getElementById(id)!;
        const root = host.shadowRoot!;
        const style = getComputedStyle(root.querySelector('h2')!);
        return {
          color: style.color,
          margin: style.marginTop,
          shows: root.querySelector('slot')!.assignedElements().length,
          text: root.textContent.trim(),
        };
      })
    );
  const styled = { color: 'rgb(1, 2, 3)', margin: '7px', text: 'Title' };

  it("applies its styles under style-src 'self' and Trusted Types, and replaces server markup", async () => {
    await page.goto(`${served.url}late`);
    expect(await panels()).toEqual([
      { ...styled, shows: 1 },
      { ...styled, shows: 1 },
    ]);
    expect(served.violations()).toEqual([]);
    expect(problems).toEqual([]);
  });

  it('renders at once when it is defined before the parser reaches it', async () => {
    await page.goto(`${served.url}early`);
    // The parser leaves the server's template as an inert child: the element has its root already.
    expect(await panels()).toEqual([
      { ...styled, shows: 2 },
      { ...styled, shows: 1 },
    ]);
    expect(await page.locator('#served template').count()).toBe(1);
    expect(await page.evaluate(() => window.connectedWith)).toEqual([0, 0]);
    // Chromium says so.
    expect(problems.filter((text) => !text.includes('second declarative shadow root'))).toEqual([]);
  });

  it('follows forced colors', async () => {
    await page.emulateMedia({ forcedColors: 'active' });
    await page.goto(`${served.url}late`);
    const [forced, border] = await page.evaluate(() => [
      matchMedia('(forced-colors: active)').matches,
      getComputedStyle(document.getElementById('plain')!.shadowRoot!.querySelector('h2')!)
        .borderTopStyle,
    ]);
    expect(border).toBe(forced ? 'dashed' : 'none');
    // The other engines may not emulate it.
    if (engine === 'chromium') expect(forced).toBe(true);
  });

  it('cannot use an id across the boundary, and can point out of it at an element', async () => {
    await page.goto(`${served.url}late`);
    const found = await page.evaluate(() => {
      const root = document.getElementById('host')!.shadowRoot!;
      const outside = document.getElementById('outside')!;
      const opener = document.getElementById('opener')!;
      const byId = root.getElementById('by-id')!;
      const byElement = root.getElementById('by-element')!;
      byElement.ariaLabelledByElements = [outside];
      opener.ariaControlsElements = [byId];
      opener.setAttribute('aria-describedby', 'by-id');
      return {
        // Both ends in the light DOM: the slots change nothing.
        children: document.querySelector<HTMLInputElement>('#own')!.labels![0]!.textContent,
        idInside: byId.ariaLabelledByElements?.length ?? 0,
        idOutside: opener.ariaDescribedByElements?.length ?? 0,
        inward: opener.ariaControlsElements?.length ?? 0,
        outward: byElement.ariaLabelledByElements?.[0] === outside,
      };
    });
    expect(found).toEqual({
      children: 'Own',
      idInside: 0,
      idOutside: 0,
      inward: 0,
      outward: true,
    });
    if (engine !== 'chromium') return;
    const client = await page.context().newCDPSession(page);
    const { nodes } = await client.send('Accessibility.getFullAXTree');
    const names = nodes
      .filter(({ role }) => role?.value === 'textbox')
      .map(({ name }) => String(name?.value ?? ''));
    await client.detach();
    expect(names).toEqual(['', 'Outside', 'Own']);
  });
});
