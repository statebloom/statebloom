// @vitest-environment node
//
// What `render()` puts into a page before its tag is defined upgrades once it is, in the three engines.
// Each test has a page of its own, since the WebKit defect this is about (#1225) goes away for good once
// anything on the page has read `customElements`. Nothing here may do so before the first `render()`.
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium, firefox, webkit, type Browser, type Page } from '@playwright/test';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';

import { serveFixture } from './overlays/overlay-browser.test.support.js';
import type { PolicyPage } from './policy-page.test.support.js';
import { scaledTimeout as scaled } from './timeout-scale.test.support.js';

const index = join(dirname(fileURLToPath(import.meta.url)), 'index.ts');

const entry = `
import { html, render, svg } from ${JSON.stringify(index)};
window.define = () => {
  customElements.define('x-late', class extends HTMLElement {
    #value;
    constructor() {
      super();
      this.seen = [];
    }
    get value() { return this.#value; }
    set value(next) {
      this.#value = next;
      this.seen.push('value');
    }
    connectedCallback() {
      this.seen.push('connected');
      this.setAttribute('role', 'alert');
    }
  });
};
window.show = () => {
  const row = (id) => html\`<x-late id=\${id} .value=\${id}><p>Text</p></x-late>\`;
  render(
    html\`<x-late id="static"></x-late>\${row('nested')}
      <svg>\${svg\`<foreignObject><x-late id="in-svg"></x-late></foreignObject>\`}</svg>\`,
    document.querySelector('main')
  );
};
window.ready = true;
`;

declare global {
  interface Window {
    define: () => void;
    show: () => void;
  }
}

const requested = process.env['STATEBLOOM_ENGINES']?.split(',').map((engine) => engine.trim());
const engines = Object.entries({ chromium, firefox, webkit }).filter(
  ([engine]) => requested?.includes(engine) ?? true
);

describe.each(engines)('elements render() creates in %s', (_engine, type) => {
  let server: PolicyPage;
  let browser: Browser | undefined;
  let page: Page;

  beforeAll(async () => {
    server = await serveFixture(entry, '<main></main>');
    browser = await type.launch();
  }, scaled(60_000));
  afterAll(async () => {
    await browser?.close().catch(() => undefined);
    await server?.close();
  }, scaled(30_000));
  beforeEach(async () => {
    page = await browser!.newPage();
    await page.goto(server.url);
    await page.waitForFunction(() => (globalThis as { ready?: boolean }).ready === true);
  });
  afterEach(async () => {
    await page.close();
  });

  const roles = (): Promise<unknown> =>
    page.evaluate(() =>
      Object.fromEntries(
        [...document.querySelectorAll('x-late')].map((el) => [el.id, el.getAttribute('role')])
      )
    );

  it('upgrade when their tag is defined after the render', async () => {
    await page.evaluate(() => window.show());
    expect(await roles()).toEqual({ static: null, nested: null, 'in-svg': null });
    await page.evaluate(() => window.define());
    expect(await roles()).toEqual({ static: 'alert', nested: 'alert', 'in-svg': 'alert' });
  });

  it('are upgraded before their properties are set when the tag is defined already', async () => {
    const found = await page.evaluate(() => {
      window.define();
      window.show();
      const nested = document.getElementById('nested') as HTMLElement & { seen: string[] };
      return {
        ownValue: Object.hasOwn(nested, 'value'),
        seen: nested.seen,
        svgNamespace: document.querySelector('foreignObject')!.namespaceURI,
      };
    });
    expect(found).toEqual({
      ownValue: false,
      seen: ['value', 'connected'],
      svgNamespace: 'http://www.w3.org/2000/svg',
    });
  });
});
