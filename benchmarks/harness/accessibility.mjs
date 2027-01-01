#!/usr/bin/env node
// benchmarks/harness/accessibility.mjs — whether Chrome turns its accessibility tree on here. An app
// that holds macOS's Accessibility permission can make it do so; the tree of 10,000 rows then takes
// about 400 ms of the main thread, inside some samples and outside others (issue #1111).
//
// Usage: node benchmarks/harness/accessibility.mjs
//   Says whether it is on in Playwright's Chromium, and proves that the check can tell, by forcing
//   it on. Exit: 0 off; 1 on; 2 the check missed the forced one, or a failure.

import { chromium } from '@playwright/test';
import { isEntryPoint } from '../../scripts/lib/entry-point.mjs';
import { runGuard } from '../../scripts/statebloom-guards/lib.mjs';

/** A client was seen to switch the tree on about 2 s after a browser started; wait well past that. */
const WATCH_MS = 5000;
const STEP_MS = 250;

/**
 * Opens a window, changes its page for a few seconds and says whether Chrome serialized an
 * accessibility tree for it. Only a window is asked about: headless Chrome has none for an app to see.
 * @param {{ executablePath?: string, args?: string[] }} [launch]
 */
export async function accessibilityActive(launch = {}) {
  const browser = await chromium.launch({ ...launch, headless: false });
  try {
    const page = await browser.newPage();
    await browser.startTracing(page, { categories: ['accessibility'] });
    await page.setContent('<main></main>');
    for (let waited = 0; waited < WATCH_MS; waited += STEP_MS) {
      // A string, as the page's globals are not this file's.
      await page.evaluate(
        "document.querySelector('main').appendChild(document.createElement('button')).textContent = 'row'"
      );
      await page.waitForTimeout(STEP_MS);
    }
    const { traceEvents } = JSON.parse(String(await browser.stopTracing()));
    return traceEvents.some((event) => String(event.name).startsWith('SerializeLifecycleStage'));
  } finally {
    await browser.close();
  }
}

async function main() {
  if (!(await accessibilityActive({ args: ['--force-renderer-accessibility'] }))) {
    throw new Error('accessibility was forced on and the check did not see it');
  }
  const on = await accessibilityActive();
  console.log(`accessibility: ${on ? 'on' : 'off'} (forced on, the check sees it)`);
  return on ? 1 : 0;
}

if (isEntryPoint(import.meta.url)) await runGuard('accessibility', main);
