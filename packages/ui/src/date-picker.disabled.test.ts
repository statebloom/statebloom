// DatePicker: pushing `disabled: true` while the calendar is open closes the dialog, and no day /
// preset / clear control can commit afterwards. The Slider counterpart lives in
// `slider.disabled.test.ts`.
import './test-setup.js';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { defineDatePicker, type DatePickerElement } from './date-picker.js';
import { taskEnd } from './declared.test.support.js';
import { mountPicker, type PickerOptions } from './date-picker.test.support.js';

beforeAll(() => {
  defineDatePicker();
});

afterEach(() => {
  document.body.replaceChildren();
});

async function mountDate(config: PickerOptions): Promise<DatePickerElement> {
  const el = mountPicker(config);
  el.querySelector<HTMLButtonElement>('[data-date-picker-trigger]')?.click();
  await taskEnd();
  return el;
}

describe('disabling an open DatePicker stops commits', () => {
  it('a disabled config pushed while open closes the dialog and a day click cannot commit', async () => {
    const onChange = vi.fn();
    const config: PickerOptions = {
      label: 'Date',
      locale: 'en-US',
      onChange,
      value: '2026-06-10',
    };
    const el = await mountDate(config);
    const stale = el.querySelector<HTMLElement>('[data-date="2026-06-15"]');
    expect(stale).not.toBeNull();
    Object.assign(el, { ...config, disabled: true });
    await taskEnd();
    expect(el.querySelector('[data-date-picker-dialog]')).toBeNull();
    stale?.click();
    await taskEnd(); // a click that was already queued against the old dialog
    expect(onChange).not.toHaveBeenCalled();
  });

  it('a range preset and Clear from a stale dialog cannot commit once disabled', async () => {
    const onChange = vi.fn();
    const config: PickerOptions = {
      label: 'Window',
      locale: 'en-US',
      mode: 'range',
      onChange,
      presets: [{ label: 'June', range: ['2026-06-01', '2026-06-30'] }],
      value: ['2026-06-10', '2026-06-20'],
    };
    const el = await mountDate(config);
    const preset = el.querySelector<HTMLButtonElement>('[data-date-picker-preset]');
    const clear = el.querySelector<HTMLButtonElement>('[data-date-picker-clear]');
    Object.assign(el, { ...config, disabled: true });
    await taskEnd();
    preset?.click();
    await taskEnd();
    clear?.click();
    await taskEnd();
    expect(onChange).not.toHaveBeenCalled();
  });

  it('keyboard selection in an already-disabled grid commits nothing', async () => {
    const onChange = vi.fn();
    const config: PickerOptions = {
      label: 'Date',
      locale: 'en-US',
      onChange,
      value: '2026-06-10',
    };
    const el = await mountDate(config);
    const grid = el.querySelector('tbody');
    Object.assign(el, { ...config, disabled: true });
    await taskEnd();
    grid?.dispatchEvent(new KeyboardEvent('keydown', { bubbles: true, key: 'Enter' }));
    await taskEnd();
    expect(onChange).not.toHaveBeenCalled();
  });
});
