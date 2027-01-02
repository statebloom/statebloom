// Long text in `item()` and in a written `<sb-item>` on a 320px screen, with the checked-in stylesheet.
import './test-setup.js';
import { afterEach, beforeAll, describe, expect, it } from 'vitest';
import { page } from 'vitest/browser';
import { render } from '@statebloom/view';
import { defineItem, item } from './item.js';

beforeAll(async () => {
  const sheet = document.createElement('link');
  sheet.rel = 'stylesheet';
  sheet.href = new URL('../styles.css', import.meta.url).href;
  const loaded = new Promise((resolve, reject) => {
    sheet.addEventListener('load', resolve);
    sheet.addEventListener('error', reject);
  });
  document.head.append(sheet);
  await loaded;
});
afterEach(() => document.body.replaceChildren());

describe('item title', () => {
  it.each([
    ['words', 'Quarterly reconciliation of the northern regional accounts and ledgers'],
    ['one unbroken word', 'quarterly-reconciliation_'.repeat(4).replaceAll('-', '')],
  ])('is shown in full at 320px: %s', async (_name, title) => {
    await page.viewport(320, 600);
    const host = document.createElement('div');
    document.body.append(host);
    render(item({ heading: title }), host);
    const line = host.querySelector('p')!;
    expect(line.scrollWidth).toBeLessThanOrEqual(line.clientWidth);
    expect(line.getBoundingClientRect().right).toBeLessThanOrEqual(320);
  });
});

describe('a written item', () => {
  it('fits at 320px, with its actions in a row of their own under the text', async () => {
    defineItem('zx-item');
    await page.viewport(320, 600);
    document.body.innerHTML = `<zx-item>
      <div data-item-media>QR</div>
      <h3 data-item-heading>Quarterly reconciliation_of_the_northern_regional_accounts</h3>
      <p data-item-description>Sent to the finance team every Friday.</p>
      <div data-item-actions><a href="#report">Open the report</a><button>Archive</button></div>
    </zx-item>`;
    await new Promise((done) => setTimeout(done));
    const box = (part: string): DOMRect =>
      document.querySelector(`[data-item-${part}]`)!.getBoundingClientRect();
    const [heading, description, actions] = ['heading', 'description', 'actions'].map(box);
    expect(document.documentElement.scrollWidth).toBeLessThanOrEqual(320);
    expect(heading!.left).toBeGreaterThanOrEqual(box('media').right);
    expect(actions!.top).toBeGreaterThanOrEqual(description!.bottom);
    for (const line of document.querySelectorAll('zx-item > *')) {
      expect(line.scrollWidth).toBeLessThanOrEqual(line.clientWidth);
    }
  });
});
