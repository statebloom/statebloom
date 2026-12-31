// The real input of `<sb-otp-input>` under forced colors, with the checked-in stylesheet: its text
// must stay unpainted over the digit boxes and its focus indicator must show. Chromium only: forced
// colors are emulated over CDP, and only Chromium replaces `color: transparent` when they are active.
import './test-setup.js';
import type {} from '@vitest/browser-playwright';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import { cdp, page, server } from 'vitest/browser';
import { defineOtpInput, type OtpInputElement } from './otp-input.js';

const emulate = (value: 'active' | ''): Promise<unknown> =>
  cdp().send('Emulation.setEmulatedMedia', { features: [{ name: 'forced-colors', value }] });

describe.skipIf(server.browser !== 'chromium')('OTP input under forced colors', () => {
  beforeAll(async () => {
    defineOtpInput();
    const sheet = document.createElement('link');
    sheet.rel = 'stylesheet';
    sheet.href = new URL('../styles.css', import.meta.url).href;
    const loaded = new Promise((resolve, reject) => {
      sheet.addEventListener('load', resolve);
      sheet.addEventListener('error', reject);
    });
    document.head.append(sheet);
    await loaded;
    await emulate('active');
  });
  afterAll(() => emulate(''));
  afterEach(() => document.body.replaceChildren());

  function mount(): { input: HTMLInputElement; row: HTMLElement } {
    const element = document.createElement('sb-otp-input') as OtpInputElement;
    element.style.padding = '16px';
    Object.assign(element, { label: 'Code', length: 4, value: '1234' });
    document.body.append(element);
    const input = element.querySelector('input')!;
    return { input, row: input.parentElement! };
  }

  const shot = async (row: HTMLElement): Promise<string> =>
    page.screenshot({
      base64: true,
      element: row,
      save: false,
    }) as Promise<unknown> as Promise<string>;

  it.each([
    ['at rest', () => undefined],
    ['focused', (input: HTMLInputElement) => input.focus()],
    [
      'with the code selected',
      (input: HTMLInputElement) => {
        input.focus();
        input.select();
      },
    ],
  ])('paints only the box digits %s', async (_name, act) => {
    expect(matchMedia('(forced-colors: active)').matches).toBe(true);
    const { input, row } = mount();
    act(input);
    const painted = await shot(row);
    // At `font-size: 0` the input has no text, caret or selection to paint.
    input.style.fontSize = '0';
    expect(painted === (await shot(row))).toBe(true);
    expect(getComputedStyle(input).caretColor).toBe('rgba(0, 0, 0, 0)');
  });

  it('shows a system-coloured focus outline', () => {
    const { input } = mount();
    input.focus();
    const probe = document.createElement('div');
    probe.style.color = 'Highlight';
    document.body.append(probe);
    const style = getComputedStyle(input);
    expect(style.outlineStyle).toBe('solid');
    expect(style.outlineWidth).toBe('2px');
    expect(style.outlineColor).toBe(getComputedStyle(probe).color);
  });
});
