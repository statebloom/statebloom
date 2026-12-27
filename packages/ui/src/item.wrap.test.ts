// A long string title of `item()` on a 320px screen, with the checked-in stylesheet.
import './test-setup.js';
import { afterEach, beforeAll, describe, expect, it } from 'vitest';
import { page } from 'vitest/browser';
import { render } from '@statebloom/view/view';
import { item } from './item.js';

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
