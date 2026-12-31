import './test-setup.js';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { userEvent } from 'vitest/browser';
import { defineDatePicker, type DatePickerElement } from './date-picker.js';
import { CONTROL_MIN_BLOCK_CLASS } from './control-size.js';
import { taskEnd } from './declared.test.support.js';
import { mountPicker, type PickerOptions } from './date-picker.test.support.js';

beforeAll(() => {
  defineDatePicker();
});

afterEach(() => {
  document.body.replaceChildren();
});

interface Mounted {
  el: DatePickerElement;
  onChange: ReturnType<typeof vi.fn>;
  trigger: HTMLButtonElement;
}

function mount(overrides: PickerOptions = {}): Mounted {
  const onChange = vi.fn();
  const el = mountPicker({ label: 'Checkpoint date', onChange, ...overrides });
  const trigger = el.querySelector<HTMLButtonElement>('[data-date-picker-trigger]');
  if (!trigger) throw new Error('date-picker trigger not rendered');
  return { el, onChange, trigger };
}

const dialog = (el: DatePickerElement): HTMLElement | null =>
  el.querySelector('[data-date-picker-dialog]');

const focusedDay = (el: DatePickerElement): HTMLElement | null =>
  el.querySelector('[data-date-picker-day][tabindex="0"]');

const gridKey = async (
  el: DatePickerElement,
  key: string,
  init: KeyboardEventInit = {}
): Promise<void> => {
  const target = focusedDay(el) ?? el.querySelector('[data-date-picker-dialog] tbody');
  target?.dispatchEvent(new KeyboardEvent('keydown', { bubbles: true, key, ...init }));
  await taskEnd();
};

const dayCellByDate = (el: DatePickerElement, date: string): HTMLElement => {
  const day = el.querySelector<HTMLElement>(`[data-date-picker-day][data-date="${date}"]`);
  if (!day) throw new Error(`day cell ${date} not rendered`);
  return day;
};

describe('DatePickerElement a11y', () => {
  it('renders a labelled dialog-trigger button that starts collapsed', () => {
    const { el, trigger } = mount();
    expect(trigger).toHaveAttribute('aria-haspopup', 'dialog');
    expect(trigger).toHaveAttribute('aria-expanded', 'false');
    // Accessible name folds the field label together with the current (placeholder) value.
    const labelledby = trigger.getAttribute('aria-labelledby') ?? '';
    expect(labelledby.split(' ')[0]).toBe(el.querySelector('label')!.id);
    expect(dialog(el)).toBeNull();
  });

  // Without `for`, VoiceOver drops the label from the name once a date is chosen (#455). A native
  // `for` would press the trigger as well, and open the calendar.
  it('ties the label to the trigger, and its click only focuses it', async () => {
    const { el, trigger } = mount();
    const label = el.querySelector('label')!;
    expect([...trigger.labels]).toEqual([label]);
    await userEvent.click(label);
    expect(document.activeElement).toBe(trigger);
    expect(dialog(el)).toBeNull();
  });

  it('keeps the ids of `describedby`, and puts them first', () => {
    const { trigger } = mount({ describedby: 'due-help', hint: 'A workday.', invalid: true });
    const [first, hint] = trigger.getAttribute('aria-describedby')!.split(' ');
    expect(first).toBe('due-help');
    expect(document.getElementById(hint!)?.textContent).toBe('A workday.');
  });

  it('carries no invalid/describedby wiring by default and keeps a generated fallback id', () => {
    const { trigger } = mount();
    expect(trigger).not.toHaveAttribute('aria-invalid');
    expect(trigger).not.toHaveAttribute('aria-describedby');
    expect(trigger.id).not.toBe('');
  });

  // A button does not take `aria-invalid` (ARIA 1.2), so the description carries the verdict.
  const description = (el: DatePickerElement, trigger: HTMLElement): string =>
    (trigger.getAttribute('aria-describedby') ?? '')
      .split(' ')
      .map((id) => el.querySelector(`#${id}`)?.textContent?.trim())
      .filter(Boolean)
      .join(' ');

  it('describes an invalid picker-only trigger with the error message, shown under it', () => {
    const { el, trigger } = mount({ errorMessage: 'Pick a later date.', invalid: true });
    expect(trigger).not.toHaveAttribute('aria-invalid');
    expect(description(el, trigger)).toBe('Pick a later date.');
    expect(el.querySelector('[data-date-picker-error]')).toHaveAttribute('role', 'alert');
  });

  it('says an invalid trigger is invalid in its description when there is no error message', async () => {
    const byDefault = mount({ invalid: true });
    expect(description(byDefault.el, byDefault.trigger)).toBe('Invalid');
    expect(byDefault.el.querySelector('[data-date-picker-error]')).toBeNull();

    const translated = mount({ invalid: true });
    translated.el.messages = { invalidValue: 'Ungültig' };
    await translated.el.updateComplete;
    expect(description(translated.el, translated.trigger)).toBe('Ungültig');
  });

  // ADR-0008's single authored validity seam: `data-invalid` (bare presence, absent when valid) is
  // the one attribute a consumer, and this file's own Tailwind utilities, style against.
  it('exposes validity on the data-invalid styling seam (ADR-0008)', () => {
    const { el, trigger } = mount({ invalid: true });
    expect(trigger.hasAttribute('data-invalid')).toBe(true);
    // Bare presence, never `="true"`: ADR-0008 §2 (a stringly `"false"` would still match
    // `[data-invalid]`).
    expect(trigger.getAttribute('data-invalid')).toBe('');
    // Mirrored onto the host too, so `sb-date-picker[data-invalid]` is the same consumer selector
    // that works for `sb-input` / `sb-textarea`.
    expect(el.hasAttribute('data-invalid')).toBe(true);
  });

  it('drops data-invalid (absent, not "false") from trigger and host when valid', () => {
    const { el, trigger } = mount();
    expect(trigger.hasAttribute('data-invalid')).toBe(false);
    expect(el.hasAttribute('data-invalid')).toBe(false);
  });

  it('styles the invalid trigger off data-invalid, never aria-invalid, and keeps the forced-colors affordance', () => {
    const { trigger } = mount({ invalid: true });
    const cls = trigger.className;
    expect(cls).toContain('sb:data-[invalid]:border-danger');
    // `border-danger` vs. `border-border-control` is a colour-only distinction and both
    // collapse to the same border colour under forced colours. `border-style` is never
    // colour-adjusted, so the dashed border is what carries the invalid state there.
    expect(cls).toContain('sb:forced-colors:data-[invalid]:border-dashed');
    // No ARIA attribute is used as a styling hook.
    expect(cls).not.toContain('aria-[invalid');
  });

  it('shows the placeholder when unset and the formatted value when set', () => {
    const empty = mount();
    expect(empty.trigger.textContent).toContain('Choose date');

    const filled = mount({ value: '2026-06-20', locale: 'en-US' });
    // Intl medium format for en-US → "Jun 20, 2026".
    expect(filled.trigger.textContent).toContain('Jun 20, 2026');
  });

  it('opens an ARIA calendar grid with column headers on trigger click', async () => {
    const { el, trigger } = mount({ value: '2026-06-20' });
    trigger.click();
    await taskEnd();

    const box = dialog(el);
    expect(box).not.toBeNull();
    expect(box).toHaveAttribute('role', 'dialog');
    expect(box).toHaveAttribute('aria-label', 'Checkpoint date');
    expect(trigger).toHaveAttribute('aria-expanded', 'true');

    const grid = el.querySelector('[role="grid"]');
    expect(grid).not.toBeNull();
    expect(el.querySelectorAll('[role="columnheader"]')).toHaveLength(7);
    // 6 weeks × 7 days.
    expect(el.querySelectorAll('[role="gridcell"]')).toHaveLength(42);
  });

  it('focuses the selected day and marks it aria-selected on open', async () => {
    const { el, trigger } = mount({ value: '2026-06-20' });
    trigger.click();
    await taskEnd();
    const focused = focusedDay(el);
    expect(focused).toHaveAttribute('data-date', '2026-06-20');
    const cell = focused?.closest('[role="gridcell"]');
    expect(cell).toHaveAttribute('aria-selected', 'true');
  });

  it('focuses the gridcell itself, which carries the selected state', async () => {
    const { el, trigger } = mount({ value: '2026-06-20' });
    trigger.click();
    await taskEnd();
    expect(document.activeElement).toHaveAttribute('role', 'gridcell');
    expect(document.activeElement).toHaveAttribute('aria-selected', 'true');
    await gridKey(el, 'ArrowRight');
    expect(document.activeElement).toHaveAttribute('role', 'gridcell');
    expect(document.activeElement).toHaveAttribute('aria-selected', 'false');
    expect(el.querySelector('[role="grid"] [role="button"]')).toBeNull();
    expect(el.querySelector('[role="grid"]')).not.toHaveAttribute('aria-multiselectable');
  });

  it('marks today, and only today, with aria-current="date"', async () => {
    const { el, trigger } = mount();
    trigger.click();
    await taskEnd();
    const current = el.querySelectorAll('[aria-current]');
    expect(current).toHaveLength(1);
    expect(current[0]).toHaveAttribute('aria-current', 'date');
    // With no value, the calendar opens on today.
    expect(current[0]).toBe(document.activeElement);
  });

  it('moves the roving focus by day / week with arrow keys', async () => {
    const { el, trigger } = mount({ value: '2026-06-20' });
    trigger.click();
    await taskEnd();
    await gridKey(el, 'ArrowRight');
    expect(focusedDay(el)).toHaveAttribute('data-date', '2026-06-21');
    await gridKey(el, 'ArrowDown'); // +7 days
    expect(focusedDay(el)).toHaveAttribute('data-date', '2026-06-28');
    await gridKey(el, 'ArrowLeft');
    expect(focusedDay(el)).toHaveAttribute('data-date', '2026-06-27');
    await gridKey(el, 'ArrowUp'); // -7 days
    expect(focusedDay(el)).toHaveAttribute('data-date', '2026-06-20');
  });

  it('jumps to the start / end of the week with Home / End (Sunday-first en-US)', async () => {
    const { el, trigger } = mount({ value: '2026-06-20', locale: 'en-US' }); // Sat 2026-06-20
    trigger.click();
    await taskEnd();
    await gridKey(el, 'Home'); // Sunday of that week
    expect(focusedDay(el)).toHaveAttribute('data-date', '2026-06-14');
    await gridKey(el, 'End'); // Saturday of that week
    expect(focusedDay(el)).toHaveAttribute('data-date', '2026-06-20');
  });

  it('changes month with PageUp / PageDown and year with Ctrl+PageUp / Ctrl+PageDown', async () => {
    const { el, trigger } = mount({ value: '2026-06-20' });
    trigger.click();
    await taskEnd();
    await gridKey(el, 'PageDown');
    expect(focusedDay(el)).toHaveAttribute('data-date', '2026-07-20');
    await gridKey(el, 'PageUp');
    expect(focusedDay(el)).toHaveAttribute('data-date', '2026-06-20');
    await gridKey(el, 'PageDown', { ctrlKey: true });
    expect(focusedDay(el)).toHaveAttribute('data-date', '2027-06-20');
    await gridKey(el, 'PageUp', { ctrlKey: true });
    expect(focusedDay(el)).toHaveAttribute('data-date', '2026-06-20');
  });

  it('updates the month/year caption when navigating across a boundary', async () => {
    const { el, trigger } = mount({ value: '2026-06-20', locale: 'en-US' });
    trigger.click();
    await taskEnd();
    const caption = (): string | undefined => el.querySelector('h2')?.textContent?.trim();
    // The grid is labelled by the caption (APG grid naming).
    expect(el.querySelector('[role="grid"]')?.getAttribute('aria-labelledby')).toBe(
      el.querySelector('h2')?.id
    );
    expect(caption()).toBe('June 2026');
    await gridKey(el, 'PageDown');
    expect(caption()).toBe('July 2026');
  });

  it('selects a day on click — commits YYYY-MM-DD, closes, restores trigger focus', async () => {
    const { el, trigger, onChange } = mount({ value: '2026-06-20' });
    trigger.click();
    await taskEnd();
    await gridKey(el, 'ArrowRight'); // focus 2026-06-21
    focusedDay(el)?.click();
    await taskEnd();
    expect(onChange).toHaveBeenCalledWith('2026-06-21');
    expect(dialog(el)).toBeNull();
    expect(trigger).toHaveAttribute('aria-expanded', 'false');
  });

  it('selects the focused day on Enter and on Space', async () => {
    const enter = mount({ value: '2026-06-20' });
    enter.trigger.click();
    await taskEnd();
    await gridKey(enter.el, 'ArrowDown'); // 2026-06-27
    await gridKey(enter.el, 'Enter');
    expect(enter.onChange).toHaveBeenCalledWith('2026-06-27');
    expect(dialog(enter.el)).toBeNull();

    const space = mount({ value: '2026-06-20' });
    space.trigger.click();
    await taskEnd();
    await gridKey(space.el, 'ArrowLeft'); // 2026-06-19
    await gridKey(space.el, ' ');
    expect(space.onChange).toHaveBeenCalledWith('2026-06-19');
  });

  it('clears the value via the Clear control', async () => {
    const { el, trigger, onChange } = mount({ value: '2026-06-20' });
    trigger.click();
    await taskEnd();
    el.querySelector<HTMLButtonElement>('[data-date-picker-clear]')?.click();
    await taskEnd();
    expect(onChange).toHaveBeenCalledWith('');
    expect(dialog(el)).toBeNull();
  });

  it('closes on Escape without committing', async () => {
    const { el, trigger, onChange } = mount({ value: '2026-06-20' });
    trigger.click();
    await taskEnd();
    await gridKey(el, 'ArrowRight');
    await gridKey(el, 'Escape');
    expect(dialog(el)).toBeNull();
    expect(onChange).not.toHaveBeenCalled();
  });

  it('closes on an outside pointer press', async () => {
    const { el, trigger } = mount({ value: '2026-06-20' });
    const outside = document.createElement('button');
    document.body.append(outside);
    trigger.click();
    await taskEnd();
    expect(dialog(el)).not.toBeNull();
    outside.dispatchEvent(new Event('pointerdown', { bubbles: true }));
    await taskEnd();
    expect(dialog(el)).toBeNull();
  });

  it('comes back closed after a DOM move while open, then reopens and closes on an outside press', async () => {
    const { el, trigger } = mount({ value: '2026-06-20' });
    const outside = document.createElement('button');
    document.body.append(outside);
    trigger.click();
    await taskEnd();
    expect(dialog(el)).not.toBeNull();

    el.remove();
    document.body.append(el);
    const reTrigger = el.querySelector<HTMLButtonElement>('[data-date-picker-trigger]');
    expect(dialog(el)).toBeNull(); //
    expect(reTrigger).toHaveAttribute('aria-expanded', 'false'); //

    reTrigger?.click();
    await taskEnd();
    expect(dialog(el)).not.toBeNull(); //
    outside.dispatchEvent(new Event('pointerdown', { bubbles: true }));
    await taskEnd();
    expect(dialog(el)).toBeNull(); //
  });

  // A value at a year boundary must round-trip without an off-by-one timezone shift (the classic
  // `new Date('2026-12-31')`-parsed-as-UTC-then-read-in-local footgun). The picker parses and
  // re-emits the exact civil date regardless of the host timezone, and its calendar math never
  // crosses a local Date.
  it('round-trips a year-boundary value with no timezone drift', async () => {
    const { el, trigger, onChange } = mount({ value: '2026-12-31', locale: 'en-US' });
    trigger.click();
    await taskEnd();
    // The Dec 31 cell is focused and selected, not shifted to Dec 30 / Jan 1.
    expect(focusedDay(el)).toHaveAttribute('data-date', '2026-12-31');
    expect(el.querySelector('h2')?.textContent?.trim()).toBe('December 2026');
    // Cross into the next year and select Jan 1: the committed string is exactly the civil date.
    await gridKey(el, 'ArrowRight');
    expect(focusedDay(el)).toHaveAttribute('data-date', '2027-01-01');
    focusedDay(el)?.click();
    await taskEnd();
    expect(onChange).toHaveBeenCalledWith('2027-01-01');
  });

  // Names come from Intl for the given locale, not a hardcoded English table.
  it('renders locale-correct month + weekday names (es) and Monday-first ordering', async () => {
    const { el, trigger } = mount({ value: '2026-06-20', locale: 'es-ES' });
    trigger.click();
    await taskEnd();
    // Spanish month caption (lower-cased month name via Intl).
    expect(el.querySelector('h2')?.textContent?.toLowerCase()).toContain('junio');
    // es-ES is a Monday-first locale, so the first column header's full (sr-only) name is Monday.
    const firstHeader = el.querySelector('[role="columnheader"]');
    expect(firstHeader?.querySelector(String.raw`.sb\:sr-only`)?.textContent?.toLowerCase()).toBe(
      'lunes'
    );
  });

  // `data-[today]` carries a neutral inset-boundary indicator that must never compete with
  // `data-[selected]`'s accent fill. Every day cell shares the same static `dayBase` class string
  // (the `data-[today]:…`/`data-[selected]:…` Tailwind variants are always present in markup); what
  // varies per cell, and what a real browser's CSS engine keys its rules off, is which
  // `data-today`/`data-selected` boolean attributes that cell carries. jsdom does not resolve the
  // Tailwind cascade (the same limitation `override-contract.node.test.ts` has), so the class-string
  // assertion proves the styling hooks exist, and the attribute assertions prove which cells receive
  // which state. Together they cover today-only, selected-only, and both at once never competing.
  describe('today vs. selected day-cell styling', () => {
    const dayCell = (el: DatePickerElement, date: string): HTMLElement => {
      const day = el.querySelector<HTMLElement>(`[data-date-picker-day][data-date="${date}"]`);
      if (!day) throw new Error(`day cell ${date} not rendered`);
      return day;
    };

    it('wires a neutral inset boundary for today AND an accent fill for selected — as independent classes', async () => {
      const { el, trigger } = mount({ value: '2020-03-15', locale: 'en-US' });
      trigger.click();
      await taskEnd();
      // Every cell shares one static class string; both mechanisms must be present in it, gated behind
      // their own `data-[…]:` variant so the two never resolve to the same CSS property/slot.
      const anyCell = dayCell(el, '2020-03-15');
      expect(anyCell.className).toContain('sb:data-[today]:border');
      expect(anyCell.className).toContain('sb:data-[today]:border-border-control');
      expect(anyCell.className).toContain('sb:data-[selected]:bg-[color:var(--sb-accent-strong)]');
    });

    // `data-[selected]`'s only signal is `bg-[color:var(--sb-accent-strong)]`, which
    // collapses under forced-colors identically to `data-[today]`'s own (already-neutral) border.
    // The forced-colors outline treatment must be present, keyed to `data-[selected]` specifically
    // (not `data-[today]`), and must never carry `forced-color-adjust` (AC5: no opt-out here).
    it('carries a forced-colors outline treatment keyed off data-[selected], distinct from data-[today]', async () => {
      const { el, trigger } = mount({ value: '2020-03-15', locale: 'en-US' });
      trigger.click();
      await taskEnd();
      const cls = dayCell(el, '2020-03-15').className;
      expect(cls).toContain('sb:forced-colors:data-[selected]:outline');
      expect(cls).toContain('[outline-color:Highlight]');
      expect(cls).not.toMatch(/forced-colors:data-\[today\]/);
      expect(cls).not.toContain('forced-color-adjust');
    });

    it('a today, non-selected day carries `data-today` without `data-selected`', async () => {
      // No `value` → nothing is selected; the initially-focused/roving day defaults to "today".
      const realToday = new Date();
      const iso = `${String(realToday.getFullYear()).padStart(4, '0')}-${String(
        realToday.getMonth() + 1
      ).padStart(2, '0')}-${String(realToday.getDate()).padStart(2, '0')}`;
      const { el, trigger } = mount({ locale: 'en-US' });
      trigger.click();
      await taskEnd();
      const cell = dayCell(el, iso);
      expect(cell).toHaveAttribute('data-today', '');
      expect(cell).not.toHaveAttribute('data-selected');
    });

    it('a selected, non-today day carries `data-selected` without `data-today`', async () => {
      // A fixed value far from the real "today" so the two states never coincide by accident.
      const { el, trigger } = mount({ value: '2020-03-15', locale: 'en-US' });
      trigger.click();
      await taskEnd();
      const cell = dayCell(el, '2020-03-15');
      expect(cell).toHaveAttribute('data-selected', '');
      expect(cell).not.toHaveAttribute('data-today');
    });

    it('a day that is both today AND selected carries BOTH attributes — never competing', async () => {
      const realToday = new Date();
      const iso = `${String(realToday.getFullYear()).padStart(4, '0')}-${String(
        realToday.getMonth() + 1
      ).padStart(2, '0')}-${String(realToday.getDate()).padStart(2, '0')}`;
      const { el, trigger } = mount({ value: iso, locale: 'en-US' });
      trigger.click();
      await taskEnd();
      const cell = dayCell(el, iso);
      // Both boolean state attributes present simultaneously: in a real browser this activates both
      // the accent fill (`background-color`) and the neutral inset boundary (`border`) at once, since
      // they are independent CSS properties that never overwrite one another.
      expect(cell).toHaveAttribute('data-today', '');
      expect(cell).toHaveAttribute('data-selected', '');
    });
  });
});

// Optional two-date range mode plus a small neutral preset set. `mountRange` mirrors `mount()` above
// but supplies `mode: 'range'`, which is the element's runtime mode discriminant
// (`config.mode === 'range'`; see `isRangeConfig`).
interface MountedRange {
  el: DatePickerElement;
  onChange: ReturnType<typeof vi.fn>;
  trigger: HTMLButtonElement;
}

function mountRange(overrides: PickerOptions = {}): MountedRange {
  const onChange = vi.fn();
  const el = mountPicker({
    label: 'Reporting window',
    locale: 'en-US',
    mode: 'range',
    onChange,
    value: ['', ''],
    ...overrides,
  });
  const trigger = el.querySelector<HTMLButtonElement>('[data-date-picker-trigger]');
  if (!trigger) throw new Error('date-picker trigger not rendered');
  return { el, onChange, trigger };
}

describe('DatePickerElement range mode', () => {
  it('two day clicks commit {start, end} via onChange once, ordered ascending even picked in reverse', async () => {
    const { el, trigger, onChange } = mountRange();
    trigger.click();
    await taskEnd();

    // First pick (anchor): moves off "today" by one day so the second pick below can walk back past
    // it, forcing a reversed (later-then-earlier) selection order.
    await gridKey(el, 'ArrowRight');
    const anchorCell = focusedDay(el);
    const anchorDate = anchorCell?.getAttribute('data-date');
    anchorCell?.click();
    await taskEnd();
    // Awaiting the end date — no commit yet, dialog stays open (unlike single mode's commit-on-pick).
    expect(onChange).not.toHaveBeenCalled();
    expect(dialog(el)).not.toBeNull();
    expect(anchorCell?.closest('[role="gridcell"]')).toHaveAttribute('aria-selected', 'true');

    // Second pick: two days before the anchor — chronologically earlier, so this is a reverse-order
    // pick that must be swapped into start<=end before onChange fires.
    await gridKey(el, 'ArrowLeft');
    await gridKey(el, 'ArrowLeft');
    const endpointCell = focusedDay(el);
    const endpointDate = endpointCell?.getAttribute('data-date');
    endpointCell?.click();
    await taskEnd();

    expect(onChange).toHaveBeenCalledTimes(1);
    expect(onChange).toHaveBeenCalledWith([endpointDate, anchorDate]);
    // Commits and closes, same shape as single mode's commit-and-close.
    expect(dialog(el)).toBeNull();
  });

  it('aria-selects every day of the range in a multiselectable grid', async () => {
    const { el, trigger } = mountRange({
      value: ['2026-06-20', '2026-06-24'],
    });
    trigger.click();
    await taskEnd();

    const startCell = dayCellByDate(el, '2026-06-20');
    const endCell = dayCellByDate(el, '2026-06-24');
    const midCell = dayCellByDate(el, '2026-06-22');
    const outsideCell = dayCellByDate(el, '2026-06-25');

    expect(startCell.closest('[role="gridcell"]')).toHaveAttribute('aria-selected', 'true');
    expect(endCell.closest('[role="gridcell"]')).toHaveAttribute('aria-selected', 'true');
    expect(startCell).toHaveAttribute('data-selected', '');
    expect(endCell).toHaveAttribute('data-selected', '');
    expect(startCell).not.toHaveAttribute('data-in-range');
    expect(endCell).not.toHaveAttribute('data-in-range');

    expect(midCell).toHaveAttribute('data-in-range', '');
    expect(midCell).not.toHaveAttribute('data-selected');
    expect(el.querySelector('[role="grid"]')).toHaveAttribute('aria-multiselectable', 'true');
    expect(midCell).toHaveAttribute('aria-selected', 'true');
    expect(outsideCell).toHaveAttribute('aria-selected', 'false');

    expect(outsideCell).not.toHaveAttribute('data-in-range');
    expect(outsideCell).not.toHaveAttribute('data-selected');
  });

  it('announces the committed range via a visually-hidden aria-live region', async () => {
    const { el, trigger } = mountRange({
      value: ['2026-06-20', '2026-06-24'],
    });
    trigger.click();
    await taskEnd();
    const announcement = el.querySelector('[data-date-picker-range-announcement]');
    expect(announcement).not.toBeNull();
    expect(announcement).toHaveAttribute('aria-live', 'polite');
    expect(announcement?.textContent).toContain('June 20, 2026');
    expect(announcement?.textContent).toContain('June 24, 2026');
  });

  it('reaches and selects both endpoints via keyboard — Enter for the first pick, Space for the second', async () => {
    const { el, trigger, onChange } = mountRange();
    trigger.click();
    await taskEnd();
    const anchorDate = focusedDay(el)?.getAttribute('data-date');
    await gridKey(el, 'Enter');
    expect(onChange).not.toHaveBeenCalled();
    expect(dialog(el)).not.toBeNull();

    await gridKey(el, 'ArrowRight');
    const endDate = focusedDay(el)?.getAttribute('data-date');
    await gridKey(el, ' ');

    expect(onChange).toHaveBeenCalledTimes(1);
    expect(onChange).toHaveBeenCalledWith([anchorDate, endDate]);
    expect(dialog(el)).toBeNull();
  });

  it('clears a committed range via the Clear control, firing onChange with null', async () => {
    const { el, trigger, onChange } = mountRange({
      value: ['2026-06-20', '2026-06-24'],
    });
    trigger.click();
    await taskEnd();
    el.querySelector<HTMLButtonElement>('[data-date-picker-clear]')?.click();
    await taskEnd();
    expect(onChange).toHaveBeenCalledWith(['', '']);
    expect(dialog(el)).toBeNull();
  });

  it('a pick after Escape-cancelling a pending anchor starts a fresh range, not a continuation', async () => {
    const { el, trigger, onChange } = mountRange();
    trigger.click();
    await taskEnd();
    await gridKey(el, 'ArrowRight');
    const abandonedAnchor = focusedDay(el);
    abandonedAnchor?.click();
    await taskEnd(); // sets a pending anchor
    expect(dialog(el)).not.toBeNull();

    // Reopen without having completed the range — Escape cancels the pending anchor.
    await gridKey(el, 'Escape');
    expect(dialog(el)).toBeNull();

    trigger.click();
    await taskEnd();
    await gridKey(el, 'ArrowLeft');
    const firstPick = focusedDay(el);
    const firstPickDate = firstPick?.getAttribute('data-date');
    firstPick?.click();
    await taskEnd();
    expect(onChange).not.toHaveBeenCalled(); // this is a new anchor, not the second half of a range
    expect(dialog(el)).not.toBeNull();

    await gridKey(el, 'ArrowRight');
    const secondPick = focusedDay(el);
    const secondPickDate = secondPick?.getAttribute('data-date');
    secondPick?.click();
    await taskEnd();
    expect(onChange).toHaveBeenCalledTimes(1);
    expect(onChange).toHaveBeenCalledWith([firstPickDate, secondPickDate]);
  });
});

describe('DatePickerElement range mode — neutral presets', () => {
  // Mirrors the production `defaultDateRangePresets()` civil-date arithmetic exactly (UTC-anchored,
  // never a local-Date round-trip) so the expected ISO strings are computed the same way regardless
  // of which day the test happens to run on.
  interface Civil {
    day: number;
    month: number;
    year: number;
  }
  const civilToday = (): Civil => {
    const now = new Date();
    return { day: now.getDate(), month: now.getMonth(), year: now.getFullYear() };
  };
  const addDaysCivil = (c: Civil, delta: number): Civil => {
    const instant = new Date(Date.UTC(c.year, c.month, c.day) + delta * 86_400_000);
    return {
      day: instant.getUTCDate(),
      month: instant.getUTCMonth(),
      year: instant.getUTCFullYear(),
    };
  };
  const isoOfCivil = (c: Civil): string =>
    `${String(c.year).padStart(4, '0')}-${String(c.month + 1).padStart(2, '0')}-${String(
      c.day
    ).padStart(2, '0')}`;

  const DEFAULT_PRESET_LABELS = ['Today', 'Last 7 days', 'Last 30 days', 'This month'];

  // The coercive-language check on the default preset labels (`scanForCoerciveLanguage`) lives in
  // a consuming application's tests, not here: a generic styled package should not impose a
  // calm/non-coercive copy policy on every adopter (design-system-authoring.md). The generic a11y
  // assertions (roles, keyboard, ARIA, native button semantics) live here.

  it('renders the four default neutral preset buttons as native <button type="button">', async () => {
    const { el, trigger } = mountRange();
    trigger.click();
    await taskEnd();
    const buttons = Array.from(el.querySelectorAll<HTMLButtonElement>('[data-date-picker-preset]'));
    expect(buttons.map((button) => button.textContent?.trim())).toEqual(DEFAULT_PRESET_LABELS);
    for (const button of buttons) {
      expect(button.tagName).toBe('BUTTON');
      expect(button).toHaveAttribute('type', 'button');
    }
  });

  it('clicking "Last 7 days" commits the expected computed range and closes', async () => {
    const { el, trigger, onChange } = mountRange();
    trigger.click();
    await taskEnd();
    const today = civilToday();
    const expected = [isoOfCivil(addDaysCivil(today, -6)), isoOfCivil(today)];

    const button = Array.from(
      el.querySelectorAll<HTMLButtonElement>('[data-date-picker-preset]')
    ).find((candidate) => candidate.textContent?.trim() === 'Last 7 days');
    if (!button) throw new Error('"Last 7 days" preset button not rendered');
    button.click();
    await taskEnd();

    expect(onChange).toHaveBeenCalledWith(expected);
    expect(dialog(el)).toBeNull();
  });

  it('clicking "This month" commits first-of-month through today', async () => {
    const { el, trigger, onChange } = mountRange();
    trigger.click();
    await taskEnd();
    const today = civilToday();
    const expected = [
      isoOfCivil({ day: 1, month: today.month, year: today.year }),
      isoOfCivil(today),
    ];

    const button = Array.from(
      el.querySelectorAll<HTMLButtonElement>('[data-date-picker-preset]')
    ).find((candidate) => candidate.textContent?.trim() === 'This month');
    if (!button) throw new Error('"This month" preset button not rendered');
    button.click();
    await taskEnd();

    expect(onChange).toHaveBeenCalledWith(expected);
  });

  it('an empty presets: [] override renders no preset column', async () => {
    const { el, trigger } = mountRange({ presets: [] });
    trigger.click();
    await taskEnd();
    expect(el.querySelector('[data-date-picker-presets]')).toBeNull();
  });
});

// Single-date mode (no `mode` set, as `TaskFormElement`, `TaskEditFormElement`, and
// `BulkActionToolbarElement` pass) keeps its single-date behavior alongside range mode.
describe('DatePickerElement single-date mode', () => {
  it('a single-date config selects one date and fires onChange with a YYYY-MM-DD string', async () => {
    const { el, trigger, onChange } = mount({ value: '2026-06-20' });
    trigger.click();
    await taskEnd();
    await gridKey(el, 'ArrowRight');
    focusedDay(el)?.click();
    await taskEnd();
    expect(onChange).toHaveBeenCalledWith('2026-06-21');
    expect(dialog(el)).toBeNull();
    expect(el.querySelector('[data-date-picker-presets]')).toBeNull();
    expect(el.querySelector('[data-date-picker-range-announcement]')).toBeNull();
  });
});

describe('DatePickerElement Escape from dialog controls', () => {
  const escapeFrom = async (target: Element | null): Promise<KeyboardEvent> => {
    if (!target) throw new Error('control not rendered');
    const event = new KeyboardEvent('keydown', {
      bubbles: true,
      cancelable: true,
      key: 'Escape',
    });
    target.dispatchEvent(event);
    await taskEnd();
    return event;
  };

  it('Escape from the month-navigation and Clear buttons closes the calendar and returns focus to the trigger ', async () => {
    const { el, trigger, onChange } = mount({ value: '2026-06-20' });
    for (const selector of [
      '[data-date-picker-prev-month]',
      '[data-date-picker-next-month]',
      '[data-date-picker-clear]',
    ]) {
      trigger.click();
      await taskEnd();
      expect(dialog(el)).not.toBeNull();
      const source = el.querySelector<HTMLElement>(selector);
      source?.focus();
      const event = await escapeFrom(source);
      expect(event.defaultPrevented).toBe(true);
      expect(dialog(el)).toBeNull();
      expect(trigger.getAttribute('aria-expanded')).toBe('false');
      expect(document.activeElement).toBe(trigger);
    }
    expect(onChange).not.toHaveBeenCalled();
  });

  it('Escape from a range preset button closes without committing a range ', async () => {
    const { el, trigger, onChange } = mountRange();
    trigger.click();
    await taskEnd();
    const preset = el.querySelector<HTMLElement>('[data-date-picker-preset]');
    preset?.focus();
    const event = await escapeFrom(preset);
    expect(event.defaultPrevented).toBe(true);
    expect(dialog(el)).toBeNull();
    expect(trigger.getAttribute('aria-expanded')).toBe('false');
    expect(document.activeElement).toBe(trigger);
    expect(onChange).not.toHaveBeenCalled();
  });

  it('Escape from a day cell still closes once with no extra onChange', async () => {
    const { el, trigger, onChange } = mount({ value: '2026-06-20' });
    trigger.click();
    await taskEnd();
    const event = await escapeFrom(focusedDay(el));
    expect(event.defaultPrevented).toBe(true);
    expect(dialog(el)).toBeNull();
    expect(document.activeElement).toBe(trigger);
    expect(onChange).not.toHaveBeenCalled();
  });
});

// The override contract (§2/§9): the consumer `class` goes through `cn`, so with the merge entry
// loaded (`test-setup.ts` loads it, as a host does at boot) a conflicting utility replaces the
// trigger's own instead of both landing on the element.
describe('DatePickerElement class override', () => {
  it('a conflicting consumer class replaces the trigger default', () => {
    const { trigger } = mount({ class: 'min-h-12' });
    expect(trigger.classList.contains('min-h-12')).toBe(true);
    expect(trigger.classList.contains(CONTROL_MIN_BLOCK_CLASS.md)).toBe(false);
  });

  it('a conflicting consumer class replaces the text-entry trigger default', () => {
    const { trigger } = mount({ class: 'min-h-12', textEntry: true });
    expect(trigger.classList.contains('min-h-12')).toBe(true);
    expect(trigger.classList.contains(CONTROL_MIN_BLOCK_CLASS.md)).toBe(false);
  });
});
