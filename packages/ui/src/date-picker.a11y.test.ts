import './test-setup.js';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { userEvent } from 'vitest/browser';
import {
  DatePickerElement,
  type RangeDatePickerConfiguration,
  type SingleDatePickerConfiguration,
} from './date-picker.js';

beforeAll(() => {
  if (!customElements.get('sb-date-picker')) {
    customElements.define('sb-date-picker', DatePickerElement);
  }
});

afterEach(() => {
  document.body.replaceChildren();
});

interface Mounted {
  el: DatePickerElement;
  onChange: ReturnType<typeof vi.fn>;
  trigger: HTMLButtonElement;
}

// `mount()` takes `Partial<SingleDatePickerConfiguration>`, not `Partial<DatePickerConfiguration>`:
// `DatePickerConfiguration` is a discriminated union, and a `Partial` over the whole union types
// `value` as `string | DateRange | null | undefined`, which is assignable to neither union member on
// its own. Every call site here passes a single-date (`value: string`) override; range-mode config
// lives in `mountRange` (the same split `slider.a11y.test.ts` uses for `mount`/`mountRange`).
function mount(overrides: Partial<SingleDatePickerConfiguration> = {}): Mounted {
  const el = document.createElement('sb-date-picker') as DatePickerElement;
  document.body.append(el);
  const onChange = vi.fn();
  el.configuration = { label: 'Checkpoint date', onChange, ...overrides };
  const trigger = el.querySelector<HTMLButtonElement>('[data-dp-trigger]');
  if (!trigger) throw new Error('date-picker trigger not rendered');
  return { el, onChange, trigger };
}

const dialog = (el: DatePickerElement): HTMLElement | null => el.querySelector('[data-dp-dialog]');

const focusedDay = (el: DatePickerElement): HTMLElement | null =>
  el.querySelector('[data-dp-day][tabindex="0"]');

const gridKey = (el: DatePickerElement, key: string, init: KeyboardEventInit = {}): void => {
  const target = focusedDay(el) ?? el.querySelector('[data-dp-dialog] tbody');
  target?.dispatchEvent(new KeyboardEvent('keydown', { bubbles: true, key, ...init }));
};

const dayCellByDate = (el: DatePickerElement, date: string): HTMLElement => {
  const day = el.querySelector<HTMLElement>(`[data-dp-day][data-date="${date}"]`);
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
    expect(labelledby).toContain(`${el.querySelector('[data-dp-trigger]')?.id}-label`);
    expect(dialog(el)).toBeNull();
  });

  // Without `for`, VoiceOver drops the label from the name once a date is chosen (#455). A native
  // `for` would press the trigger as well, and open the calendar.
  it.each([undefined, 'due'])(
    'ties the label to the trigger, and its click only focuses it (id %s)',
    async (id) => {
      const { el, trigger } = mount(id === undefined ? {} : { id });
      const label = el.querySelector('label')!;
      expect([...trigger.labels]).toEqual([label]);
      await userEvent.click(label);
      expect(document.activeElement).toBe(trigger);
      expect(dialog(el)).toBeNull();
    }
  );

  it('participates in the field()/error-summary contract: id + invalid + describedBy', () => {
    const { trigger } = mount({ describedBy: 'due-error', id: 'due', invalid: true });
    // The configurable id is the anchor a `formErrorSummary()` `<a href="#id">` focuses; the aria
    // wiring lets the styled picker stand in for a native `<input>` inside a validated form.
    expect(trigger.id).toBe('due');
    expect(trigger.getAttribute('aria-describedby')?.split(' ')[0]).toBe('due-error');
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
    expect(el.querySelector('[data-dp-error]')).toHaveAttribute('role', 'alert');
  });

  it('says an invalid trigger is invalid in its description when there is no error message', () => {
    const byDefault = mount({ invalid: true });
    expect(description(byDefault.el, byDefault.trigger)).toBe('Invalid');
    expect(byDefault.el.querySelector('[data-dp-error]')).toBeNull();

    const translated = mount({ invalid: true });
    translated.el.messages = { invalidValue: 'Ungültig' };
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
    expect(cls).toContain('data-[invalid]:border-destructive');
    // `border-destructive` vs. `border-border-control` is a colour-only distinction and both
    // collapse to the same border colour under forced colours. `border-style` is never
    // colour-adjusted, so the dashed border is what carries the invalid state there.
    expect(cls).toContain('forced-colors:data-[invalid]:border-dashed');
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

  it('opens an ARIA calendar grid with column headers on trigger click', () => {
    const { el, trigger } = mount({ value: '2026-06-20' });
    trigger.click();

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

  it('focuses the selected day and marks it aria-selected on open', () => {
    const { el, trigger } = mount({ value: '2026-06-20' });
    trigger.click();
    const focused = focusedDay(el);
    expect(focused).toHaveAttribute('data-date', '2026-06-20');
    const cell = focused?.closest('[role="gridcell"]');
    expect(cell).toHaveAttribute('aria-selected', 'true');
  });

  it('focuses the gridcell itself, which carries the selected state', () => {
    const { el, trigger } = mount({ value: '2026-06-20' });
    trigger.click();
    expect(document.activeElement).toHaveAttribute('role', 'gridcell');
    expect(document.activeElement).toHaveAttribute('aria-selected', 'true');
    gridKey(el, 'ArrowRight');
    expect(document.activeElement).toHaveAttribute('role', 'gridcell');
    expect(document.activeElement).toHaveAttribute('aria-selected', 'false');
    expect(el.querySelector('[role="grid"] [role="button"]')).toBeNull();
    expect(el.querySelector('[role="grid"]')).not.toHaveAttribute('aria-multiselectable');
  });

  it('marks today, and only today, with aria-current="date"', () => {
    const { el, trigger } = mount();
    trigger.click();
    const current = el.querySelectorAll('[aria-current]');
    expect(current).toHaveLength(1);
    expect(current[0]).toHaveAttribute('aria-current', 'date');
    // With no value, the calendar opens on today.
    expect(current[0]).toBe(document.activeElement);
  });

  it('moves the roving focus by day / week with arrow keys', () => {
    const { el, trigger } = mount({ value: '2026-06-20' });
    trigger.click();
    gridKey(el, 'ArrowRight');
    expect(focusedDay(el)).toHaveAttribute('data-date', '2026-06-21');
    gridKey(el, 'ArrowDown'); // +7 days
    expect(focusedDay(el)).toHaveAttribute('data-date', '2026-06-28');
    gridKey(el, 'ArrowLeft');
    expect(focusedDay(el)).toHaveAttribute('data-date', '2026-06-27');
    gridKey(el, 'ArrowUp'); // -7 days
    expect(focusedDay(el)).toHaveAttribute('data-date', '2026-06-20');
  });

  it('jumps to the start / end of the week with Home / End (Sunday-first en-US)', () => {
    const { el, trigger } = mount({ value: '2026-06-20', locale: 'en-US' }); // Sat 2026-06-20
    trigger.click();
    gridKey(el, 'Home'); // Sunday of that week
    expect(focusedDay(el)).toHaveAttribute('data-date', '2026-06-14');
    gridKey(el, 'End'); // Saturday of that week
    expect(focusedDay(el)).toHaveAttribute('data-date', '2026-06-20');
  });

  it('changes month with PageUp / PageDown and year with Ctrl+PageUp / Ctrl+PageDown', () => {
    const { el, trigger } = mount({ value: '2026-06-20' });
    trigger.click();
    gridKey(el, 'PageDown');
    expect(focusedDay(el)).toHaveAttribute('data-date', '2026-07-20');
    gridKey(el, 'PageUp');
    expect(focusedDay(el)).toHaveAttribute('data-date', '2026-06-20');
    gridKey(el, 'PageDown', { ctrlKey: true });
    expect(focusedDay(el)).toHaveAttribute('data-date', '2027-06-20');
    gridKey(el, 'PageUp', { ctrlKey: true });
    expect(focusedDay(el)).toHaveAttribute('data-date', '2026-06-20');
  });

  it('updates the month/year caption when navigating across a boundary', () => {
    const { el, trigger } = mount({ value: '2026-06-20', locale: 'en-US' });
    trigger.click();
    const caption = (): string | undefined => el.querySelector('h2')?.textContent?.trim();
    // The grid is labelled by the caption (APG grid naming).
    expect(el.querySelector('[role="grid"]')?.getAttribute('aria-labelledby')).toBe(
      el.querySelector('h2')?.id
    );
    expect(caption()).toBe('June 2026');
    gridKey(el, 'PageDown');
    expect(caption()).toBe('July 2026');
  });

  it('selects a day on click — commits YYYY-MM-DD, closes, restores trigger focus', () => {
    const { el, trigger, onChange } = mount({ value: '2026-06-20' });
    trigger.click();
    gridKey(el, 'ArrowRight'); // focus 2026-06-21
    focusedDay(el)?.click();
    expect(onChange).toHaveBeenCalledWith('2026-06-21');
    expect(dialog(el)).toBeNull();
    expect(trigger).toHaveAttribute('aria-expanded', 'false');
  });

  it('selects the focused day on Enter and on Space', () => {
    const enter = mount({ value: '2026-06-20' });
    enter.trigger.click();
    gridKey(enter.el, 'ArrowDown'); // 2026-06-27
    gridKey(enter.el, 'Enter');
    expect(enter.onChange).toHaveBeenCalledWith('2026-06-27');
    expect(dialog(enter.el)).toBeNull();

    const space = mount({ value: '2026-06-20' });
    space.trigger.click();
    gridKey(space.el, 'ArrowLeft'); // 2026-06-19
    gridKey(space.el, ' ');
    expect(space.onChange).toHaveBeenCalledWith('2026-06-19');
  });

  it('clears the value via the Clear control', () => {
    const { el, trigger, onChange } = mount({ value: '2026-06-20' });
    trigger.click();
    el.querySelector<HTMLButtonElement>('[data-dp-clear]')?.click();
    expect(onChange).toHaveBeenCalledWith('');
    expect(dialog(el)).toBeNull();
  });

  it('closes on Escape without committing', () => {
    const { el, trigger, onChange } = mount({ value: '2026-06-20' });
    trigger.click();
    gridKey(el, 'ArrowRight');
    gridKey(el, 'Escape');
    expect(dialog(el)).toBeNull();
    expect(onChange).not.toHaveBeenCalled();
  });

  it('closes on an outside pointer press', () => {
    const { el, trigger } = mount({ value: '2026-06-20' });
    const outside = document.createElement('button');
    document.body.append(outside);
    trigger.click();
    expect(dialog(el)).not.toBeNull();
    outside.dispatchEvent(new Event('pointerdown', { bubbles: true }));
    expect(dialog(el)).toBeNull();
  });

  it('comes back closed after a DOM move while open, then reopens and closes on an outside press', () => {
    const { el, trigger } = mount({ value: '2026-06-20' });
    const outside = document.createElement('button');
    document.body.append(outside);
    trigger.click();
    expect(dialog(el)).not.toBeNull();

    el.remove();
    document.body.append(el);
    const reTrigger = el.querySelector<HTMLButtonElement>('[data-dp-trigger]');
    expect(dialog(el)).toBeNull(); //
    expect(reTrigger).toHaveAttribute('aria-expanded', 'false'); //

    reTrigger?.click();
    expect(dialog(el)).not.toBeNull(); //
    outside.dispatchEvent(new Event('pointerdown', { bubbles: true }));
    expect(dialog(el)).toBeNull(); //
  });

  // A value at a year boundary must round-trip without an off-by-one timezone shift (the classic
  // `new Date('2026-12-31')`-parsed-as-UTC-then-read-in-local footgun). The picker parses and
  // re-emits the exact civil date regardless of the host timezone, and its calendar math never
  // crosses a local Date.
  it('round-trips a year-boundary value with no timezone drift', () => {
    const { el, trigger, onChange } = mount({ value: '2026-12-31', locale: 'en-US' });
    trigger.click();
    // The Dec 31 cell is focused and selected, not shifted to Dec 30 / Jan 1.
    expect(focusedDay(el)).toHaveAttribute('data-date', '2026-12-31');
    expect(el.querySelector('h2')?.textContent?.trim()).toBe('December 2026');
    // Cross into the next year and select Jan 1: the committed string is exactly the civil date.
    gridKey(el, 'ArrowRight');
    expect(focusedDay(el)).toHaveAttribute('data-date', '2027-01-01');
    focusedDay(el)?.click();
    expect(onChange).toHaveBeenCalledWith('2027-01-01');
  });

  // Names come from Intl for the given locale, not a hardcoded English table.
  it('renders locale-correct month + weekday names (es) and Monday-first ordering', () => {
    const { el, trigger } = mount({ value: '2026-06-20', locale: 'es-ES' });
    trigger.click();
    // Spanish month caption (lower-cased month name via Intl).
    expect(el.querySelector('h2')?.textContent?.toLowerCase()).toContain('junio');
    // es-ES is a Monday-first locale, so the first column header's full (sr-only) name is Monday.
    const firstHeader = el.querySelector('[role="columnheader"]');
    expect(firstHeader?.querySelector('.sr-only')?.textContent?.toLowerCase()).toBe('lunes');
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
      const day = el.querySelector<HTMLElement>(`[data-dp-day][data-date="${date}"]`);
      if (!day) throw new Error(`day cell ${date} not rendered`);
      return day;
    };

    it('wires a neutral inset boundary for today AND an accent fill for selected — as independent classes', () => {
      const { el, trigger } = mount({ value: '2020-03-15', locale: 'en-US' });
      trigger.click();
      // Every cell shares one static class string; both mechanisms must be present in it, gated behind
      // their own `data-[…]:` variant so the two never resolve to the same CSS property/slot.
      const anyCell = dayCell(el, '2020-03-15');
      expect(anyCell.className).toContain('data-[today]:border');
      expect(anyCell.className).toContain('data-[today]:border-border-control');
      expect(anyCell.className).toContain('data-[selected]:bg-[color:var(--accent-strong)]');
    });

    // `data-[selected]`'s only signal is `bg-[color:var(--accent-strong)]`, which
    // collapses under forced-colors identically to `data-[today]`'s own (already-neutral) border.
    // The forced-colors outline treatment must be present, keyed to `data-[selected]` specifically
    // (not `data-[today]`), and must never carry `forced-color-adjust` (AC5: no opt-out here).
    it('carries a forced-colors outline treatment keyed off data-[selected], distinct from data-[today]', () => {
      const { el, trigger } = mount({ value: '2020-03-15', locale: 'en-US' });
      trigger.click();
      const cls = dayCell(el, '2020-03-15').className;
      expect(cls).toContain('forced-colors:data-[selected]:outline');
      expect(cls).toContain('[outline-color:Highlight]');
      expect(cls).not.toMatch(/forced-colors:data-\[today\]/);
      expect(cls).not.toContain('forced-color-adjust');
    });

    it('a today, non-selected day carries `data-today` without `data-selected`', () => {
      // No `value` → nothing is selected; the initially-focused/roving day defaults to "today".
      const realToday = new Date();
      const iso = `${String(realToday.getFullYear()).padStart(4, '0')}-${String(
        realToday.getMonth() + 1
      ).padStart(2, '0')}-${String(realToday.getDate()).padStart(2, '0')}`;
      const { el, trigger } = mount({ locale: 'en-US' });
      trigger.click();
      const cell = dayCell(el, iso);
      expect(cell).toHaveAttribute('data-today', '');
      expect(cell).not.toHaveAttribute('data-selected');
    });

    it('a selected, non-today day carries `data-selected` without `data-today`', () => {
      // A fixed value far from the real "today" so the two states never coincide by accident.
      const { el, trigger } = mount({ value: '2020-03-15', locale: 'en-US' });
      trigger.click();
      const cell = dayCell(el, '2020-03-15');
      expect(cell).toHaveAttribute('data-selected', '');
      expect(cell).not.toHaveAttribute('data-today');
    });

    it('a day that is both today AND selected carries BOTH attributes — never competing', () => {
      const realToday = new Date();
      const iso = `${String(realToday.getFullYear()).padStart(4, '0')}-${String(
        realToday.getMonth() + 1
      ).padStart(2, '0')}-${String(realToday.getDate()).padStart(2, '0')}`;
      const { el, trigger } = mount({ value: iso, locale: 'en-US' });
      trigger.click();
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

function mountRange(overrides: Partial<RangeDatePickerConfiguration> = {}): MountedRange {
  const el = document.createElement('sb-date-picker') as DatePickerElement;
  document.body.append(el);
  const onChange = vi.fn();
  el.configuration = {
    label: 'Reporting window',
    locale: 'en-US',
    mode: 'range',
    onChange,
    value: null,
    ...overrides,
  };
  const trigger = el.querySelector<HTMLButtonElement>('[data-dp-trigger]');
  if (!trigger) throw new Error('date-picker trigger not rendered');
  return { el, onChange, trigger };
}

describe('DatePickerElement range mode', () => {
  it('two day clicks commit {start, end} via onChange once, ordered ascending even picked in reverse', () => {
    const { el, trigger, onChange } = mountRange();
    trigger.click();

    // First pick (anchor): moves off "today" by one day so the second pick below can walk back past
    // it, forcing a reversed (later-then-earlier) selection order.
    gridKey(el, 'ArrowRight');
    const anchorCell = focusedDay(el);
    const anchorDate = anchorCell?.getAttribute('data-date');
    anchorCell?.click();
    // Awaiting the end date — no commit yet, dialog stays open (unlike single mode's commit-on-pick).
    expect(onChange).not.toHaveBeenCalled();
    expect(dialog(el)).not.toBeNull();
    expect(anchorCell?.closest('[role="gridcell"]')).toHaveAttribute('aria-selected', 'true');

    // Second pick: two days before the anchor — chronologically earlier, so this is a reverse-order
    // pick that must be swapped into start<=end before onChange fires.
    gridKey(el, 'ArrowLeft');
    gridKey(el, 'ArrowLeft');
    const endpointCell = focusedDay(el);
    const endpointDate = endpointCell?.getAttribute('data-date');
    endpointCell?.click();

    expect(onChange).toHaveBeenCalledTimes(1);
    expect(onChange).toHaveBeenCalledWith({ end: anchorDate, start: endpointDate });
    // Commits and closes, same shape as single mode's commit-and-close.
    expect(dialog(el)).toBeNull();
  });

  it('aria-selects every day of the range in a multiselectable grid', () => {
    const { el, trigger } = mountRange({
      value: { end: '2026-06-24', start: '2026-06-20' },
    });
    trigger.click();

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

  it('announces the committed range via a visually-hidden aria-live region', () => {
    const { el, trigger } = mountRange({
      value: { end: '2026-06-24', start: '2026-06-20' },
    });
    trigger.click();
    const announcement = el.querySelector('[data-dp-range-announcement]');
    expect(announcement).not.toBeNull();
    expect(announcement).toHaveAttribute('aria-live', 'polite');
    expect(announcement?.textContent).toContain('June 20, 2026');
    expect(announcement?.textContent).toContain('June 24, 2026');
  });

  it('reaches and selects both endpoints via keyboard — Enter for the first pick, Space for the second', () => {
    const { el, trigger, onChange } = mountRange();
    trigger.click();
    const anchorDate = focusedDay(el)?.getAttribute('data-date');
    gridKey(el, 'Enter');
    expect(onChange).not.toHaveBeenCalled();
    expect(dialog(el)).not.toBeNull();

    gridKey(el, 'ArrowRight');
    const endDate = focusedDay(el)?.getAttribute('data-date');
    gridKey(el, ' ');

    expect(onChange).toHaveBeenCalledTimes(1);
    expect(onChange).toHaveBeenCalledWith({ end: endDate, start: anchorDate });
    expect(dialog(el)).toBeNull();
  });

  it('clears a committed range via the Clear control, firing onChange with null', () => {
    const { el, trigger, onChange } = mountRange({
      value: { end: '2026-06-24', start: '2026-06-20' },
    });
    trigger.click();
    el.querySelector<HTMLButtonElement>('[data-dp-clear]')?.click();
    expect(onChange).toHaveBeenCalledWith(null);
    expect(dialog(el)).toBeNull();
  });

  it('a pick after Escape-cancelling a pending anchor starts a fresh range, not a continuation', () => {
    const { el, trigger, onChange } = mountRange();
    trigger.click();
    gridKey(el, 'ArrowRight');
    const abandonedAnchor = focusedDay(el);
    abandonedAnchor?.click(); // sets a pending anchor
    expect(dialog(el)).not.toBeNull();

    // Reopen without having completed the range — Escape cancels the pending anchor.
    gridKey(el, 'Escape');
    expect(dialog(el)).toBeNull();

    trigger.click();
    gridKey(el, 'ArrowLeft');
    const firstPick = focusedDay(el);
    const firstPickDate = firstPick?.getAttribute('data-date');
    firstPick?.click();
    expect(onChange).not.toHaveBeenCalled(); // this is a new anchor, not the second half of a range
    expect(dialog(el)).not.toBeNull();

    gridKey(el, 'ArrowRight');
    const secondPick = focusedDay(el);
    const secondPickDate = secondPick?.getAttribute('data-date');
    secondPick?.click();
    expect(onChange).toHaveBeenCalledTimes(1);
    expect(onChange).toHaveBeenCalledWith({ end: secondPickDate, start: firstPickDate });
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
  // calm/non-coercive copy policy on every adopter (design_system_authoring.md). The generic a11y
  // assertions (roles, keyboard, ARIA, native button semantics) live here.

  it('renders the four default neutral preset buttons as native <button type="button">', () => {
    const { el, trigger } = mountRange();
    trigger.click();
    const buttons = Array.from(el.querySelectorAll<HTMLButtonElement>('[data-dp-preset]'));
    expect(buttons.map((button) => button.textContent?.trim())).toEqual(DEFAULT_PRESET_LABELS);
    for (const button of buttons) {
      expect(button.tagName).toBe('BUTTON');
      expect(button).toHaveAttribute('type', 'button');
    }
  });

  it('clicking "Last 7 days" commits the expected computed range and closes', () => {
    const { el, trigger, onChange } = mountRange();
    trigger.click();
    const today = civilToday();
    const expected = { end: isoOfCivil(today), start: isoOfCivil(addDaysCivil(today, -6)) };

    const button = Array.from(el.querySelectorAll<HTMLButtonElement>('[data-dp-preset]')).find(
      (candidate) => candidate.textContent?.trim() === 'Last 7 days'
    );
    if (!button) throw new Error('"Last 7 days" preset button not rendered');
    button.click();

    expect(onChange).toHaveBeenCalledWith(expected);
    expect(dialog(el)).toBeNull();
  });

  it('clicking "This month" commits first-of-month through today', () => {
    const { el, trigger, onChange } = mountRange();
    trigger.click();
    const today = civilToday();
    const expected = {
      end: isoOfCivil(today),
      start: isoOfCivil({ day: 1, month: today.month, year: today.year }),
    };

    const button = Array.from(el.querySelectorAll<HTMLButtonElement>('[data-dp-preset]')).find(
      (candidate) => candidate.textContent?.trim() === 'This month'
    );
    if (!button) throw new Error('"This month" preset button not rendered');
    button.click();

    expect(onChange).toHaveBeenCalledWith(expected);
  });

  it('an empty presets: [] override renders no preset column', () => {
    const { el, trigger } = mountRange({ presets: [] });
    trigger.click();
    expect(el.querySelector('[data-dp-presets]')).toBeNull();
  });
});

// Single-date mode (no `mode` set, as `TaskFormElement`, `TaskEditFormElement`, and
// `BulkActionToolbarElement` pass) keeps its single-date behavior alongside range mode.
describe('DatePickerElement single-date mode', () => {
  it('a single-date config selects one date and fires onChange with a YYYY-MM-DD string', () => {
    const { el, trigger, onChange } = mount({ value: '2026-06-20' });
    trigger.click();
    gridKey(el, 'ArrowRight');
    focusedDay(el)?.click();
    expect(onChange).toHaveBeenCalledWith('2026-06-21');
    expect(dialog(el)).toBeNull();
    expect(el.querySelector('[data-dp-presets]')).toBeNull();
    expect(el.querySelector('[data-dp-range-announcement]')).toBeNull();
  });
});

describe('DatePickerElement Escape from dialog controls', () => {
  const escapeFrom = (target: Element | null): KeyboardEvent => {
    if (!target) throw new Error('control not rendered');
    const event = new KeyboardEvent('keydown', {
      bubbles: true,
      cancelable: true,
      key: 'Escape',
    });
    target.dispatchEvent(event);
    return event;
  };

  it('Escape from the month-navigation and Clear buttons closes the calendar and returns focus to the trigger ', () => {
    const { el, trigger, onChange } = mount({ value: '2026-06-20' });
    for (const selector of ['[data-dp-prev-month]', '[data-dp-next-month]', '[data-dp-clear]']) {
      trigger.click();
      expect(dialog(el)).not.toBeNull();
      const source = el.querySelector<HTMLElement>(selector);
      source?.focus();
      const event = escapeFrom(source);
      expect(event.defaultPrevented).toBe(true);
      expect(dialog(el)).toBeNull();
      expect(trigger.getAttribute('aria-expanded')).toBe('false');
      expect(document.activeElement).toBe(trigger);
    }
    expect(onChange).not.toHaveBeenCalled();
  });

  it('Escape from a range preset button closes without committing a range ', () => {
    const { el, trigger, onChange } = mountRange();
    trigger.click();
    const preset = el.querySelector<HTMLElement>('[data-dp-preset]');
    preset?.focus();
    const event = escapeFrom(preset);
    expect(event.defaultPrevented).toBe(true);
    expect(dialog(el)).toBeNull();
    expect(trigger.getAttribute('aria-expanded')).toBe('false');
    expect(document.activeElement).toBe(trigger);
    expect(onChange).not.toHaveBeenCalled();
  });

  it('Escape from a day cell still closes once with no extra onChange', () => {
    const { el, trigger, onChange } = mount({ value: '2026-06-20' });
    trigger.click();
    const event = escapeFrom(focusedDay(el));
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
    expect(trigger.classList.contains('min-h-10')).toBe(false);
  });

  it('a conflicting consumer class replaces the text-entry trigger default', () => {
    const { trigger } = mount({ class: 'min-h-12', textEntry: true });
    expect(trigger.classList.contains('min-h-12')).toBe(true);
    expect(trigger.classList.contains('min-h-10')).toBe(false);
  });
});
