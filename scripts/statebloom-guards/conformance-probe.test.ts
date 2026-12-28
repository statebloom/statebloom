// The pointer-press measurement of scripts/conformance/probe.mjs (2.5.2): an empty list means nothing
// unless every kind of control is pressed, those below the window included.

import { existsSync } from 'node:fs';
import { chromium } from '@playwright/test';
import { expect, it } from 'vitest';
import { pressedControls } from '../conformance/pressed.mjs';

it('presses accordion triggers, buttons by role and controls below the window', async () => {
  // The guards job installs no Playwright browser, so there it drives the runner's own Chrome.
  const browser = await chromium.launch(
    existsSync(chromium.executablePath()) ? {} : { channel: 'chrome' }
  );
  try {
    const page = await browser.newPage({ viewport: { height: 900, width: 1280 } });
    const act = "onpointerdown=\"this.setAttribute('aria-expanded', 'true')\"";
    await page.setContent(`<div class="gallery-demo">
      <sb-accordion-trigger ${act}>Trigger</sb-accordion-trigger>
      <div role="button" ${act}>By role</div>
      <button onclick="this.setAttribute('aria-expanded', 'true')">On release</button>
      <div style="height: 2000px"></div>
      <button ${act}>Below the window</button>
    </div>`);
    expect(await pressedControls(page)).toEqual(['Trigger', 'By role', 'Below the window']);
  } finally {
    await browser.close();
  }
});
