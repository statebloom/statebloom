// The centred surface of `openDialog()` on a narrow screen, with the checked-in stylesheet: every size
// keeps a gutter beside it, and a wide screen gets the size's own width.
import './test-setup.js';
import { afterEach, beforeAll, describe, expect, it } from 'vitest';
import { page } from 'vitest/browser';
import type { DialogSize } from '@statebloom/view/overlays';
import { openDialog, type DialogHandle } from './dialog.js';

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

const sizes: readonly (readonly [DialogSize, number])[] = [
  ['sm', 384],
  ['md', 448],
  ['lg', 672],
  ['xl', 896],
];

const surface = (size: DialogSize): DOMRect => {
  handle = openDialog({
    heading: 'Delete project',
    message: 'This cannot be undone.',
    size,
    onClose() {},
  });
  const dialog = document.querySelector('dialog')!;
  // It grows into its place.
  for (const animation of dialog.getAnimations()) animation.finish();
  return dialog.getBoundingClientRect();
};

describe.each(sizes)('centred dialog, size %s', (size, cap) => {
  it.each([320, 375])('keeps a 16px gutter at %ipx', async (width) => {
    await page.viewport(width, 600);
    const rect = surface(size);
    expect(rect.left).toBe(16);
    expect(rect.right).toBe(width - 16);
  });

  it(`is ${cap}px wide on a wide screen`, async () => {
    await page.viewport(1280, 600);
    expect(surface(size).width).toBe(cap);
  });
});
