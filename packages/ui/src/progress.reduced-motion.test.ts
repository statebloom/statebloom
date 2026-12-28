// The indeterminate `progress()` bar under reduced motion, with the checked-in stylesheet. With no
// animation left, its painted pixels are the only thing telling it apart from a determinate value.
// The fill colour each `tone` paints, solid and striped, is read from the same stylesheet.
// Chromium only: the media features are emulated over CDP.
import './test-setup.js';
import type {} from '@vitest/browser-playwright';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import { cdp, page, server } from 'vitest/browser';
import { render } from '@statebloom/view';
import { progress, type ProgressOptions } from './progress.js';

const emulate = (features: Record<string, string>): Promise<unknown> =>
  cdp().send('Emulation.setEmulatedMedia', {
    features: Object.entries(features).map(([name, value]) => ({ name, value })),
  });

describe.skipIf(server.browser !== 'chromium')('indeterminate progress, reduced motion', () => {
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
  afterAll(() => emulate({}));
  afterEach(() => {
    document.body.replaceChildren();
    delete document.documentElement.dataset['theme'];
  });

  const shot = async (options: Omit<ProgressOptions, 'label'>): Promise<string> => {
    const host = document.createElement('div');
    host.style.cssText = 'width: 200px; padding: 8px';
    document.body.replaceChildren(host);
    render(progress({ label: 'Upload', size: 'lg', ...options }), host);
    return page.screenshot({
      base64: true,
      element: host,
      save: false,
    }) as Promise<unknown> as Promise<string>;
  };

  it.each([
    ['light', ''],
    ['dark', ''],
    ['light', 'active'],
    ['dark', 'active'],
  ])('is not mistaken for a value (%s, forced colors "%s")', async (theme, forced) => {
    await emulate({ 'prefers-reduced-motion': 'reduce', 'forced-colors': forced });
    document.documentElement.dataset['theme'] = theme;
    const indeterminate = await shot({ indeterminate: true });
    expect(indeterminate).not.toBe(await shot({ value: 0 }));
    expect(indeterminate).not.toBe(await shot({ value: 40 }));
    expect(indeterminate).not.toBe(await shot({ value: 100 }));
  });

  const resolveColor = (token: string): string => {
    const probe = document.createElement('div');
    probe.style.color = `var(${token})`;
    document.body.append(probe);
    const { color } = getComputedStyle(probe);
    probe.remove();
    return color;
  };

  const fillStyle = (options: Omit<ProgressOptions, 'label'>): CSSStyleDeclaration => {
    const host = document.createElement('div');
    document.body.replaceChildren(host);
    render(progress({ label: 'Upload', ...options }), host);
    return getComputedStyle(host.querySelector('[role="progressbar"] > div')!);
  };

  it.each([
    [undefined, '--sb-accent-strong'],
    ['neutral', '--sb-neutral-strong'],
    ['info', '--sb-info-strong'],
    ['success', '--sb-success-strong'],
    ['warning', '--sb-warning-strong'],
    ['destructive', '--sb-danger-strong'],
  ] as const)('tone %s paints %s, solid and striped', async (tone, token) => {
    const toned = tone === undefined ? {} : { tone };
    await emulate({ 'prefers-reduced-motion': 'no-preference' });
    const color = resolveColor(token);
    expect(fillStyle({ ...toned, value: 40 }).backgroundColor).toBe(color);
    expect(fillStyle({ ...toned, indeterminate: true }).backgroundColor).toBe(color);
    await emulate({ 'prefers-reduced-motion': 'reduce' });
    const striped = fillStyle({ ...toned, indeterminate: true });
    expect(striped.backgroundImage).toContain('repeating-linear-gradient');
    expect(striped.backgroundImage).toContain(color);
  });
});
