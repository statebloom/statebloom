// benchmarks/agents/harness/hidden-test.mjs — runs the acceptance test of a task against a built application.
// The checks find everything by role and accessible name and press real keys, so one test scores every stack.

import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { stripVTControlCharacters } from 'node:util';
import { chromium } from '@playwright/test';
import { openPage, withSite } from './site.mjs';

// axe-core comes with the Playwright integration that the workspace depends on.
const { resolve } = createRequire(import.meta.resolve('@axe-core/playwright'));
const AXE = readFileSync(resolve('axe-core/axe.min.js'), 'utf8');

/**
 * @typedef {import('./site.mjs').Api} Api
 * @typedef {{ page: import('@playwright/test').Page, requests: import('./site.mjs').ApiRequest[] }} Site
 * @typedef {{
 *   api?: Api,
 *   id: string,
 *   kind: 'accessibility' | 'function',
 *   path?: string,
 *   run(site: Site): Promise<string[] | void>,
 * }} Check A check fails by throwing, or by the problems it returns.
 * @typedef {{ api: Api, checks: Check[], id: string, prompt: string }} Task
 * @typedef {{ id: string, kind: Check['kind'], problems: string[] }} CheckResult
 */

/** The WCAG A and AA violations in the page as it is now, one line for each rule. */
export async function scan(page) {
  await page.evaluate(`${AXE}\n;undefined`);
  return page.evaluate(`axe.run(document, {
    resultTypes: ['violations'],
    runOnly: ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa'],
  }).then(({ violations }) =>
    violations.map(({ help, id, nodes }) => 'axe ' + id + ': ' + help + ' (' + nodes[0].target.join(' ') + ')')
  )`);
}

/** Where focus is: `body`, or the element's tag with its text. */
export const focusedElement = (page) =>
  page.evaluate(() => {
    /* oxlint-disable no-undef -- runs in the page */
    let active = document.activeElement;
    while (active?.shadowRoot?.activeElement) active = active.shadowRoot.activeElement;
    if (active === null || active === document.body || active === document.documentElement) {
      return 'body';
    }
    return `${active.localName} ${(active.textContent ?? '').trim().slice(0, 60)}`;
    /* oxlint-enable no-undef */
  });

/**
 * The first text on the page that people can see. An application may also have it in a hidden element, for a screen
 * reader.
 */
export const shown = (page, text) => page.getByText(text).filter({ visible: true }).first();

/** Whether a live region says `text`, now or when the page last changed it. */
export const isAnnounced = (page, text) =>
  page
    .locator(
      '[role="status"], [role="alert"], [aria-live="polite"], [aria-live="assertive"], output'
    )
    .filter({ hasText: text })
    .first()
    .waitFor({ state: 'attached', timeout: 1500 })
    .then(
      () => true,
      () => false
    );

/** The first line of an error, which Playwright follows with a log. */
const firstLine = (error) =>
  stripVTControlCharacters(String(error?.message ?? error))
    .split('\n')
    .filter((line) => line.trim() !== '')
    .slice(0, 2)
    .join(' ')
    .slice(0, 300);

/**
 * @param {Task} task
 * @param {string} dist
 * @returns {Promise<CheckResult[]>}
 */
export async function runHiddenTest(task, dist) {
  const browser = await chromium.launch();
  try {
    return await withSite(dist, async (origin) => {
      const results = [];
      for (const { api = task.api, id, kind, path = '/', run } of task.checks) {
        let problems;
        const site = await openPage({ api, browser, dist, origin, path });
        try {
          problems = (await run(site)) ?? [];
        } catch (error) {
          problems = [firstLine(error)];
        } finally {
          await site.close();
        }
        results.push({ id, kind, problems });
      }
      return results;
    });
  } finally {
    await browser.close();
  }
}

/** @param {CheckResult[]} results */
export function scoreOf(results) {
  const failed = results.filter(({ problems }) => problems.length > 0);
  return {
    accessibilityDefects: failed
      .filter(({ kind }) => kind === 'accessibility')
      .reduce((count, { problems }) => count + problems.length, 0),
    passed: failed.every(({ kind }) => kind !== 'function'),
  };
}
