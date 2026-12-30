// Range presets honour `min`/`max` like the calendar and typed routes do: an out-of-bounds preset is
// ARIA-disabled and commits nothing, and an in-bounds preset commits and closes the dialog.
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

async function mountRange(overrides: PickerOptions): Promise<DatePickerElement> {
  const el = mountPicker({ label: 'Window', locale: 'en-US', mode: 'range', ...overrides });
  el.querySelector<HTMLButtonElement>('[data-date-picker-trigger]')?.click();
  await taskEnd();
  return el;
}

function preset(el: DatePickerElement, label: string): HTMLButtonElement {
  const button = [...el.querySelectorAll<HTMLButtonElement>('[data-date-picker-preset]')].find(
    (candidate) => candidate.textContent?.trim() === label
  );
  if (!button) throw new Error(`preset ${label} not rendered`);
  return button;
}

describe('range presets respect min/max', () => {
  const presets = [
    { label: 'June', range: ['2026-06-01', '2026-06-30'] },
    { label: 'Mid June', range: ['2026-06-12', '2026-06-18'] },
  ] as const;

  it('an out-of-bounds preset is ARIA-disabled and does not commit', async () => {
    const onChange = vi.fn();
    const el = await mountRange({ max: '2026-06-20', min: '2026-06-10', onChange, presets });
    const june = preset(el, 'June');
    expect(june.getAttribute('aria-disabled')).toBe('true');
    june.click();
    await taskEnd();
    expect(onChange).not.toHaveBeenCalled();
    expect(el.querySelector('[data-date-picker-dialog]')).not.toBeNull();
  });

  it('an in-bounds preset still commits and closes the dialog', async () => {
    const onChange = vi.fn();
    const el = await mountRange({ max: '2026-06-20', min: '2026-06-10', onChange, presets });
    const mid = preset(el, 'Mid June');
    expect(mid.hasAttribute('aria-disabled')).toBe(false);
    mid.click();
    await taskEnd();
    expect(onChange).toHaveBeenCalledExactlyOnceWith(['2026-06-12', '2026-06-18']);
    expect(el.querySelector('[data-date-picker-dialog]')).toBeNull();
  });

  it('without min/max every preset commits', async () => {
    const onChange = vi.fn();
    const el = await mountRange({ onChange, presets });
    expect(preset(el, 'June').hasAttribute('aria-disabled')).toBe(false);
    preset(el, 'June').click();
    await taskEnd();
    expect(onChange).toHaveBeenCalledExactlyOnceWith(['2026-06-01', '2026-06-30']);
  });
});
