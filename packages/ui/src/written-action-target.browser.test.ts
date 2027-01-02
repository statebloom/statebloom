// @vitest-environment node
//
// The plain action link of a written callout, empty state and error state, as the docs show it, is a
// target at least 24px high (#1226), observed in Chromium against the checked-in `styles.css`.
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium, type Browser, type Page } from '@playwright/test';
import { build } from 'vite';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { servePolicyPage, type PolicyPage } from '../../view/dist/policy-page.test.support.js';
import { scaledTimeout as scaled } from './timeout-scale.test.support.js';

const here = dirname(fileURLToPath(import.meta.url));
const source = (file: string): string => JSON.stringify(resolve(here, file));

const entry = `
import { defineCallout } from ${source('callout.ts')};
import { defineEmptyState } from ${source('empty-state.ts')};
import { defineErrorState } from ${source('error-state.ts')};
defineCallout();
defineEmptyState();
defineErrorState();
`;

const CASES = ['callout', 'empty-lg', 'empty-sm', 'error-banner', 'error-card'] as const;

const fixture = `<!doctype html><html data-theme="light"><meta charset="utf-8"><title>written actions</title>
<link rel="stylesheet" href="/styles.css">
<sb-callout id="callout">
  <h3 data-callout-heading>Your trial ends in 3 days</h3>
  <div data-callout-action><a href="/billing">Add one</a></div>
</sb-callout>
<sb-empty-state id="empty-lg">
  <h2 data-empty-state-heading>No members yet</h2>
  <div data-empty-state-action><a href="/invite">Invite</a></div>
</sb-empty-state>
<sb-empty-state id="empty-sm" size="sm">
  <h2 data-empty-state-heading>No members yet</h2>
  <div data-empty-state-action><a href="/invite">Invite</a></div>
</sb-empty-state>
<sb-error-state id="error-banner" layout="banner">
  <p data-error-state-message>Members did not load.</p>
  <div data-error-state-actions><a href="/members">Retry</a></div>
</sb-error-state>
<sb-error-state id="error-card">
  <p data-error-state-message>Members did not load.</p>
  <div data-error-state-actions><a href="/members">Retry</a></div>
</sb-error-state>
<script type="module" src="/bundle.js"></script>`;

async function bundle(): Promise<string> {
  const entryFile = join(mkdtempSync(join(tmpdir(), 'sb-written-action-')), 'entry.ts');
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
}

let server: PolicyPage;
let browser: Browser | undefined;
let page: Page;

beforeAll(async () => {
  server = await servePolicyPage({
    '/': fixture,
    '/bundle.js': await bundle(),
    '/styles.css': readFileSync(resolve(here, '../styles.css'), 'utf8'),
  });
  browser = await chromium.launch();
  page = await browser.newPage();
  await page.goto(server.url);
  await page.waitForFunction(() => document.querySelector('sb-error-state:not(:defined)') === null);
}, scaled(60_000));

afterAll(async () => {
  await page?.close().catch(() => undefined);
  await browser?.close().catch(() => undefined);
  await server?.close();
}, scaled(30_000));

describe.each(['comfortable', 'compact'])('a written action link at %s density', (density) => {
  it.each(CASES)('is at least 24px high in %s and takes no extra room', async (id) => {
    const heights = await page.$eval(
      `#${id} a`,
      (link, value) => {
        document.documentElement.dataset['density'] = value;
        const row = link.parentElement!;
        const styled = row.getBoundingClientRect().height;
        const target = link.getBoundingClientRect().height;
        link.setAttribute('class', 'own');
        const plain = row.getBoundingClientRect().height;
        link.removeAttribute('class');
        return { target, styled, plain };
      },
      density
    );
    expect(heights.target).toBeGreaterThanOrEqual(24);
    expect(heights.styled).toBe(heights.plain);
  });
});
