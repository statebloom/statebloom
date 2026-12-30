// The close button of the overlay with the checked-in stylesheet and no CSS reset (#501): no
// browser-default fill or border, and a shape that forced colors still draws.
import './test-setup.js';
import type {} from '@vitest/browser-playwright';
import { afterEach, beforeAll, describe, expect, it } from 'vitest';
import { cdp, server } from 'vitest/browser';
import { openDialog, type DialogHandle } from './dialog.js';

const TRANSPARENT = 'rgba(0, 0, 0, 0)';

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

let handle: DialogHandle | undefined;
afterEach(() => handle?.dispose());

const closeButton = (): HTMLButtonElement => {
  handle = openDialog({
    heading: 'Delete project',
    message: 'This cannot be undone.',
    onClose() {},
  });
  return document.querySelector<HTMLButtonElement>('[data-dialog-close]')!;
};

describe('overlay close button', () => {
  it('has no browser-default fill or border', () => {
    const style = getComputedStyle(closeButton());
    expect(style.backgroundColor).toBe(TRANSPARENT);
    expect(style.borderTopColor).toBe(TRANSPARENT);
  });

  // Forced colors are emulated over CDP, which only Chromium offers in Browser Mode.
  it.skipIf(server.browser !== 'chromium')('has a drawn border in forced colors', async () => {
    const emulate = (value: 'active' | '') =>
      cdp().send('Emulation.setEmulatedMedia', { features: [{ name: 'forced-colors', value }] });
    await emulate('active');
    try {
      const style = getComputedStyle(closeButton());
      expect(style.borderTopStyle).toBe('solid');
      expect(style.borderTopWidth).toBe('1px');
      expect(style.borderTopColor).not.toBe(TRANSPARENT);
    } finally {
      await emulate('');
    }
  });
});
