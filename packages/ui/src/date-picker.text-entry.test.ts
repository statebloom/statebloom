// Direct text entry for the date picker in single-date mode. Range-mode typed entry has its own
// suite (`date-picker.range-text-entry.test.ts`).
//
// This suite is organized around the typed value contract (parse, validate, commit), while
// `date-picker.a11y.test.ts` is organized around the APG calendar dialog pattern. Both mount the
// same element the same way.
import './test-setup.js';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { userEvent } from 'vitest/browser';
import { html, render, type TemplateResult } from '@statebloom/view';
import { button } from './button.js';
import { defineDatePicker, type DatePickerElement } from './date-picker.js';
import { taskEnd } from './declared.test.support.js';
import { mountPicker, type PickerOptions } from './date-picker.test.support.js';
import { descriptionIdOf } from './error-description.test.support.js';

beforeAll(() => {
  defineDatePicker();
});

afterEach(() => {
  document.body.replaceChildren();
});

interface Mounted {
  el: DatePickerElement;
  input: HTMLInputElement;
  onChange: ReturnType<typeof vi.fn>;
  trigger: HTMLButtonElement;
}

function mountEntry(overrides: PickerOptions = {}): Mounted {
  const onChange = vi.fn();
  const el = mountPicker({
    label: 'Checkpoint date',
    locale: 'en-US',
    onChange,
    textEntry: true,
    ...overrides,
  });
  const input = el.querySelector<HTMLInputElement>('[data-date-picker-input]');
  const trigger = el.querySelector<HTMLButtonElement>('[data-date-picker-trigger]');
  if (!input) throw new Error('date-picker text-entry input not rendered');
  if (!trigger) throw new Error('date-picker trigger not rendered');
  return { el, input, onChange, trigger };
}

/** Type `text` into the entry field and commit it the way a keyboard user does — Enter. */
async function typeAndEnter(input: HTMLInputElement, text: string): Promise<void> {
  input.value = text;
  input.dispatchEvent(new Event('input', { bubbles: true }));
  await taskEnd();
  input.dispatchEvent(
    new KeyboardEvent('keydown', { bubbles: true, cancelable: true, key: 'Enter' })
  );
  await taskEnd();
}

/** Type `text` and commit it the way a pointer user does — leave the field (native `change`). */
async function typeAndBlur(input: HTMLInputElement, text: string): Promise<void> {
  input.value = text;
  input.dispatchEvent(new Event('input', { bubbles: true }));
  await taskEnd();
  input.dispatchEvent(new Event('change', { bubbles: true }));
  await taskEnd();
}

const errorNode = (el: DatePickerElement): HTMLElement | null =>
  el.querySelector('[data-date-picker-error]');

const hintNode = (el: DatePickerElement): HTMLElement | null =>
  el.querySelector('[data-date-picker-hint]');

const dialog = (el: DatePickerElement): HTMLElement | null =>
  el.querySelector('[data-date-picker-dialog]');

const dayCellByDate = (el: DatePickerElement, date: string): HTMLElement => {
  const day = el.querySelector<HTMLElement>(`[data-date-picker-day][data-date="${date}"]`);
  if (!day) throw new Error(`day cell ${date} not rendered`);
  return day;
};

// ── AC1: type a complete date without opening the calendar ────────────────────────────────────────
describe('date-picker typed entry — committing a value', () => {
  it('commits a complete typed date on Enter without ever opening the calendar', async () => {
    const { el, input, onChange, trigger } = mountEntry();
    await typeAndEnter(input, '2026-06-20');

    expect(onChange).toHaveBeenCalledTimes(1);
    expect(onChange).toHaveBeenCalledWith('2026-06-20');
    // The dialog was never rendered, and the trigger never reported itself expanded.
    expect(dialog(el)).toBeNull();
    expect(trigger).toHaveAttribute('aria-expanded', 'false');
    expect(errorNode(el)).toBeNull();
  });

  it('commits a complete typed date when the field is left (native change)', async () => {
    const { el, input, onChange } = mountEntry();
    await typeAndBlur(input, '2026-01-02');

    expect(onChange).toHaveBeenCalledTimes(1);
    expect(onChange).toHaveBeenCalledWith('2026-01-02');
    expect(dialog(el)).toBeNull();
  });

  it('does not re-fire onChange when the field is left again with nothing retyped', async () => {
    const { input, onChange } = mountEntry();
    await typeAndEnter(input, '2026-06-20');
    expect(onChange).toHaveBeenCalledTimes(1);

    input.dispatchEvent(new Event('change', { bubbles: true }));
    await taskEnd();
    expect(onChange).toHaveBeenCalledTimes(1);
  });

  it('does not commit while the user is still typing an incomplete value', async () => {
    const { el, input, onChange } = mountEntry();
    input.value = '2026-06-2';
    input.dispatchEvent(new Event('input', { bubbles: true }));
    await taskEnd();

    expect(onChange).not.toHaveBeenCalled();
    // Calm: no error is shown mid-typing either — only on commit.
    expect(errorNode(el)).toBeNull();
  });

  it('seeds the field from the controlled value and mirrors a calendar pick back into it', async () => {
    const { el, input, trigger } = mountEntry({ value: '2026-06-20' });
    expect(input.value).toBe('2026-06-20');

    trigger.click();
    await taskEnd();
    dayCellByDate(el, '2026-06-25').click();
    await taskEnd();
    expect(el.querySelector<HTMLInputElement>('[data-date-picker-input]')?.value).toBe(
      '2026-06-25'
    );
  });
});

// ── AC2: one canonical value/change contract shared by both routes ────────────────────────────────
describe('date-picker typed entry — one canonical contract', () => {
  it('typed entry and calendar selection produce byte-identical onChange arguments and rendered state', async () => {
    // Route A — typed.
    const typed = mountEntry();
    await typeAndEnter(typed.input, '2026-06-25');

    // Route B — calendar.
    const picked = mountEntry({ value: '2026-06-20' });
    picked.trigger.click();
    await taskEnd();
    dayCellByDate(picked.el, '2026-06-25').click();
    await taskEnd();

    // Identical committed argument…
    expect(typed.onChange.mock.calls).toEqual([['2026-06-25']]);
    expect(picked.onChange.mock.calls).toEqual([['2026-06-25']]);
    // …and identical observable post-commit state (field text + no lingering error).
    const typedInput = typed.el.querySelector<HTMLInputElement>('[data-date-picker-input]');
    const pickedInput = picked.el.querySelector<HTMLInputElement>('[data-date-picker-input]');
    expect(typedInput?.value).toBe('2026-06-25');
    expect(pickedInput?.value).toBe(typedInput?.value);
    expect(errorNode(typed.el)).toBeNull();
    expect(errorNode(picked.el)).toBeNull();
  });

  it('clearing via typed entry and via the Clear control both commit the same empty value', async () => {
    const typed = mountEntry({ value: '2026-06-20' });
    await typeAndEnter(typed.input, '');

    const cleared = mountEntry({ value: '2026-06-20' });
    cleared.trigger.click();
    await taskEnd();
    cleared.el.querySelector<HTMLButtonElement>('[data-date-picker-clear]')?.click();
    await taskEnd();

    expect(typed.onChange.mock.calls).toEqual([['']]);
    expect(cleared.onChange.mock.calls).toEqual([['']]);
    expect(typed.el.querySelector<HTMLInputElement>('[data-date-picker-input]')?.value).toBe('');
    expect(cleared.el.querySelector<HTMLInputElement>('[data-date-picker-input]')?.value).toBe('');
  });
});

// ── AC3: the accepted format is visible before entry and programmatically associated ──────────────
describe('date-picker typed entry — format hint', () => {
  it('renders a visible format hint before any entry and points aria-describedby at it', () => {
    const { el, input } = mountEntry();
    const hint = hintNode(el);
    expect(hint).not.toBeNull();
    expect(hint?.textContent).toContain('YYYY-MM-DD');
    // Visible, not sr-only — the format has to be readable before typing starts.
    expect(hint?.className ?? '').not.toContain('sb:sr-only');
    expect(input.getAttribute('aria-describedby') ?? '').toContain(hint?.id ?? 'missing');
  });

  it('accepts a caller-supplied hint override', async () => {
    const { el } = mountEntry();
    el.messages = { formatHint: 'Año-Mes-Día (YYYY-MM-DD)' };
    await el.updateComplete;
    expect(hintNode(el)?.textContent).toContain('Año-Mes-Día');
  });

  it('composes hint AND error ids into aria-describedby, hint first, keeping caller describedBy', async () => {
    const { el, input } = mountEntry({ describedby: 'outer-help' });
    await typeAndEnter(input, 'nonsense');

    const ids = (input.getAttribute('aria-describedby') ?? '').split(' ');
    const hintId = hintNode(el)?.id ?? '';
    const errorId = descriptionIdOf(errorNode(el));
    expect(hintId).not.toBe('');
    expect(errorId).not.toBe('');
    // Neither source silently replaces the other (the `composeDescribedBy` contract).
    expect(ids).toContain('outer-help');
    expect(ids).toContain(hintId);
    expect(ids).toContain(errorId);
    expect(ids.indexOf(hintId)).toBeLessThan(ids.indexOf(errorId));
  });
});

// ── AC4: invalid / incomplete / out-of-range / ambiguous input ────────────────────────────────────
describe('date-picker typed entry — calm rejection, never a silent reinterpretation', () => {
  const rejected: ReadonlyArray<readonly [string, string]> = [
    ['unparseable text', 'not a date'],
    ['an incomplete value', '2026-06'],
    ['a bare year', '2026'],
    ['a day-out-of-month value', '2026-02-30'],
    ['a month-out-of-range value', '2026-13-01'],
    ['a month-first value with a month that does not exist', '13/01/2026'],
    ['a long-form locale value', 'June 20, 2026'],
    ['a two-digit-year value', '26-06-20'],
  ];

  for (const [description, raw] of rejected) {
    it(`rejects ${description} (${raw}) with an inline alert and commits nothing`, async () => {
      const { el, input, onChange } = mountEntry();
      await typeAndEnter(input, raw);

      expect(onChange).not.toHaveBeenCalled();
      const error = errorNode(el);
      expect(error).not.toBeNull();
      expect(error).toHaveAttribute('role', 'alert');
      expect(input).toHaveAttribute('aria-invalid', 'true');
      // The rejected text stays in the field for the user to correct — never rewritten for them.
      expect(el.querySelector<HTMLInputElement>('[data-date-picker-input]')?.value).toBe(raw);
    });
  }

  it('never rolls 2026-02-30 forward into March', async () => {
    const { input, onChange } = mountEntry();
    await typeAndEnter(input, '2026-02-30');
    expect(onChange).not.toHaveBeenCalled();
    // Negative control: the day *before* the rollover boundary is accepted normally.
    const ok = mountEntry();
    await typeAndEnter(ok.input, '2026-02-28');
    expect(ok.onChange).toHaveBeenCalledWith('2026-02-28');
  });

  it('shows the caller-supplied invalid-format message when given', async () => {
    const { el, input } = mountEntry();
    el.messages = { invalidFormat: 'Use four-digit-year ISO order.' };
    await typeAndEnter(input, 'nope');
    expect(errorNode(el)?.textContent).toContain('Use four-digit-year ISO order.');
  });

  it('clears the inline error as soon as the user resumes typing (calm, not sticky)', async () => {
    const { el, input } = mountEntry();
    await typeAndEnter(input, 'nope');
    expect(errorNode(el)).not.toBeNull();

    input.value = 'nope2';
    input.dispatchEvent(new Event('input', { bubbles: true }));
    await taskEnd();
    expect(errorNode(el)).toBeNull();
    expect(el.querySelector('[data-date-picker-input]')).toHaveAttribute('aria-invalid', 'false');
  });

  it('recovers: a corrected value commits normally after a rejected one', async () => {
    const { el, input, onChange } = mountEntry();
    await typeAndEnter(input, '2026-02-30');
    expect(onChange).not.toHaveBeenCalled();

    const live = el.querySelector<HTMLInputElement>('[data-date-picker-input]');
    if (!live) throw new Error('input vanished');
    await typeAndEnter(live, '2026-03-02');
    expect(onChange).toHaveBeenCalledTimes(1);
    expect(onChange).toHaveBeenCalledWith('2026-03-02');
    expect(errorNode(el)).toBeNull();
  });

  it('renders a static caller-supplied errorMessage while invalid, without any typing', () => {
    const { el, input } = mountEntry({
      errorMessage: 'Pick a date inside the plan.',
      invalid: true,
    });
    const error = errorNode(el);
    expect(error?.textContent).toContain('Pick a date inside the plan.');
    expect(input).toHaveAttribute('aria-invalid', 'true');
  });
});

// ── The single authored validity seam ─────────────────────────────────────────────────────────────
// ADR-0008 §5: `aria-invalid` is the accessibility-tree channel (asserted throughout the
// suites above) and `data-invalid` is the styling seam. The entry field's invalid affordance keys
// off `data-invalid` only, because `internals.ariaInvalid` reflection sets the a11y-tree semantic
// without writing a DOM attribute, so no `aria-[…]:` styling variant would match it.
describe('date-picker typed entry — validity styling seam (ADR-0008)', () => {
  it('mirrors a rejected value onto the entry field as bare-presence data-invalid alongside aria-invalid', async () => {
    const { el, input } = mountEntry();
    await typeAndEnter(input, 'not a date');
    const live = el.querySelector<HTMLInputElement>('[data-date-picker-input]');
    expect(live).toHaveAttribute('aria-invalid', 'true');
    expect(live?.hasAttribute('data-invalid')).toBe(true);
    expect(live?.getAttribute('data-invalid')).toBe(''); // bare presence, never ="true"
    expect(el.hasAttribute('data-invalid')).toBe(true);
  });

  it('mirrors consumer-declared invalid onto the entry field and the host', () => {
    const { el, input } = mountEntry({ invalid: true });
    expect(input.hasAttribute('data-invalid')).toBe(true);
    expect(el.hasAttribute('data-invalid')).toBe(true);
  });

  it('drops data-invalid (absent, not "false") from field and host when valid', () => {
    const { el, input } = mountEntry();
    expect(input.hasAttribute('data-invalid')).toBe(false);
    expect(el.hasAttribute('data-invalid')).toBe(false);
  });

  it('styles the entry field off data-invalid, never aria-invalid, and keeps the forced-colors affordance', () => {
    const { input } = mountEntry();
    const cls = input.className;
    expect(cls).toContain('sb:data-[invalid]:border-2');
    expect(cls).toContain('sb:data-[invalid]:border-danger');
    expect(cls).toContain('sb:forced-colors:data-[invalid]:border-dashed');
    expect(cls).not.toContain('aria-[invalid');
  });
});

// ── AC4 (out of range) + AC6 (min/max boundaries) ─────────────────────────────────────────────────
describe('date-picker typed entry — min/max boundaries', () => {
  const bounds = { max: '2026-06-30', min: '2026-06-01' } as const;

  it('accepts both inclusive boundary dates', async () => {
    const low = mountEntry(bounds);
    await typeAndEnter(low.input, '2026-06-01');
    expect(low.onChange).toHaveBeenCalledWith('2026-06-01');

    const high = mountEntry(bounds);
    await typeAndEnter(high.input, '2026-06-30');
    expect(high.onChange).toHaveBeenCalledWith('2026-06-30');
  });

  it('rejects a date one day before min and one day after max, committing nothing', async () => {
    const before = mountEntry(bounds);
    await typeAndEnter(before.input, '2026-05-31');
    expect(before.onChange).not.toHaveBeenCalled();
    expect(errorNode(before.el)?.textContent ?? '').toContain('Jun 1, 2026');

    const after = mountEntry(bounds);
    await typeAndEnter(after.input, '2026-07-01');
    expect(after.onChange).not.toHaveBeenCalled();
    expect(errorNode(after.el)).not.toBeNull();
  });

  it('honours a min-only and a max-only bound', async () => {
    const minOnly = mountEntry({ min: '2026-06-01' });
    await typeAndEnter(minOnly.input, '2026-05-31');
    expect(minOnly.onChange).not.toHaveBeenCalled();
    await typeAndEnter(
      minOnly.el.querySelector<HTMLInputElement>('[data-date-picker-input]')!,
      '2030-01-01'
    );
    expect(minOnly.onChange).toHaveBeenCalledWith('2030-01-01');

    const maxOnly = mountEntry({ max: '2026-06-30' });
    await typeAndEnter(maxOnly.input, '2026-07-01');
    expect(maxOnly.onChange).not.toHaveBeenCalled();
  });

  it('shows a caller-supplied out-of-range message when given', async () => {
    const { el, input } = mountEntry(bounds);
    el.messages = { outOfRange: () => 'Outside the review window.' };
    await typeAndEnter(input, '2026-07-01');
    expect(errorNode(el)?.textContent).toContain('Outside the review window.');
  });

  it('marks out-of-bounds calendar days aria-disabled and refuses to commit them', async () => {
    const { el, trigger, onChange } = mountEntry({ ...bounds, value: '2026-06-15' });
    trigger.click();
    await taskEnd();

    const outside = dayCellByDate(el, '2026-07-01');
    expect(outside).toHaveAttribute('aria-disabled', 'true');
    expect(outside).toHaveAttribute('data-disabled');
    outside.click();
    await taskEnd();
    expect(onChange).not.toHaveBeenCalled();
    expect(dialog(el)).not.toBeNull();

    // Negative control — an in-bounds sibling in the same open grid still commits.
    const inside = dayCellByDate(el, '2026-06-16');
    expect(inside).not.toHaveAttribute('aria-disabled', 'true');
    inside.click();
    await taskEnd();
    expect(onChange).toHaveBeenCalledWith('2026-06-16');
  });

  it('refuses an out-of-bounds day selected with the keyboard too', async () => {
    const { el, trigger, onChange } = mountEntry({ ...bounds, value: '2026-06-30' });
    trigger.click();
    await taskEnd();
    const focused = el.querySelector<HTMLElement>('[data-date-picker-day][tabindex="0"]');
    focused?.dispatchEvent(new KeyboardEvent('keydown', { bubbles: true, key: 'ArrowRight' }));
    await taskEnd();
    const nowFocused = el.querySelector<HTMLElement>('[data-date-picker-day][tabindex="0"]');
    expect(nowFocused).toHaveAttribute('data-date', '2026-07-01');
    nowFocused?.dispatchEvent(new KeyboardEvent('keydown', { bubbles: true, key: 'Enter' }));
    await taskEnd();
    expect(onChange).not.toHaveBeenCalled();
  });
});

// ── AC5: keyboard movement between entry and calendar, predictable focus return ───────────────────
describe('date-picker typed entry — keyboard traversal and focus return', () => {
  it('opens the calendar from the entry field with Alt+ArrowDown', async () => {
    const { el, input } = mountEntry({ value: '2026-06-20' });
    input.dispatchEvent(
      new KeyboardEvent('keydown', {
        altKey: true,
        bubbles: true,
        cancelable: true,
        key: 'ArrowDown',
      })
    );
    await taskEnd();
    expect(dialog(el)).not.toBeNull();
  });

  it('leaves a plain ArrowDown alone so caret movement inside the field still works', async () => {
    const { el, input } = mountEntry();
    input.dispatchEvent(
      new KeyboardEvent('keydown', { bubbles: true, cancelable: true, key: 'ArrowDown' })
    );
    await taskEnd();
    expect(dialog(el)).toBeNull();
  });

  it('returns focus to the calendar trigger after Escape and after a day pick', async () => {
    const escaped = mountEntry({ value: '2026-06-20' });
    escaped.trigger.click();
    await taskEnd();
    escaped.el
      .querySelector<HTMLElement>('[data-date-picker-day][tabindex="0"]')
      ?.dispatchEvent(new KeyboardEvent('keydown', { bubbles: true, key: 'Escape' }));
    await taskEnd();
    expect(document.activeElement).toBe(escaped.el.querySelector('[data-date-picker-trigger]'));

    const picked = mountEntry({ value: '2026-06-20' });
    picked.trigger.click();
    await taskEnd();
    dayCellByDate(picked.el, '2026-06-25').click();
    await taskEnd();
    expect(document.activeElement).toBe(picked.el.querySelector('[data-date-picker-trigger]'));
  });

  it('renders the entry field and the trigger as two separately reachable controls', () => {
    const { el, input, trigger } = mountEntry();
    // Neither is removed from the tab order, and the trigger keeps an accessible name of its own
    // because it does not carry the formatted value as visible text.
    expect(input).not.toHaveAttribute('tabindex', '-1');
    expect(trigger).not.toHaveAttribute('tabindex', '-1');
    expect(trigger.getAttribute('aria-label') ?? '').not.toBe('');
    expect(trigger).toHaveAttribute('aria-haspopup', 'dialog');
    // The visible label is associated with the typed field, so clicking it focuses the input.
    const label = el.querySelector('label');
    expect(label).toHaveAttribute('for', input.id);
  });

  it('disables both the entry field and the trigger when disabled', () => {
    const { input, trigger } = mountEntry({ disabled: true });
    expect(input.disabled).toBe(true);
    expect(trigger.disabled).toBe(true);
  });

  it('keeps the label in the accessibility tree while visually hiding it under hideLabel', () => {
    const { el, input } = mountEntry({ hideLabel: true });
    const label = el.querySelector('label');
    expect(label?.textContent).toContain('Checkpoint date');
    expect(label).toHaveAttribute('for', input.id);
    expect(label?.className ?? '').toContain('sb:sr-only');
  });
});

// ── Without textEntry: the trigger-only shape ─────────────────────────────────────────────────────
describe('date-picker without textEntry — the trigger-only shape', () => {
  it('renders no entry field, no hint, and keeps the value-bearing trigger', () => {
    const el = mountPicker({ label: 'Checkpoint date', locale: 'en-US', value: '2026-06-20' });

    expect(el.querySelector('[data-date-picker-input]')).toBeNull();
    expect(el.querySelector('[data-date-picker-hint]')).toBeNull();
    expect(el.querySelector('[data-date-picker-error]')).toBeNull();
    const trigger = el.querySelector<HTMLButtonElement>('[data-date-picker-trigger]');
    expect(trigger?.textContent).toContain('Jun 20, 2026');
    expect(trigger).toHaveAttribute('aria-labelledby');
  });

  it('range mode without textEntry renders no entry field', async () => {
    const el = document.createElement('sb-date-picker') as DatePickerElement;
    document.body.append(el);
    const config: PickerOptions = {
      label: 'Reporting window',
      locale: 'en-US',
      mode: 'range',
      value: ['2026-06-20', '2026-06-26'],
    };
    Object.assign(el, config);
    await taskEnd();
    expect(el.querySelector('[data-date-picker-input]')).toBeNull();
  });
});

// ── An Enter that confirms an IME candidate belongs to the IME ───────────────────────────────────
describe('date-picker typed entry: Enter during an IME composition', () => {
  const composingEnters: ReadonlyArray<[string, KeyboardEventInit]> = [
    ['isComposing', { isComposing: true }],
    // WebKit sends the confirming Enter after `compositionend`, marked only by the key code.
    ['keyCode 229', { keyCode: 229 }],
  ];
  const enter = async (
    input: HTMLInputElement,
    init: KeyboardEventInit = {}
  ): Promise<KeyboardEvent> => {
    const event = new KeyboardEvent('keydown', {
      bubbles: true,
      cancelable: true,
      key: 'Enter',
      ...init,
    });
    input.dispatchEvent(event);
    await taskEnd();
    return event;
  };
  const type = async (input: HTMLInputElement, text: string): Promise<void> => {
    input.value = text;
    input.dispatchEvent(new Event('input', { bubbles: true }));
    await taskEnd();
  };
  /** Mounts the picker in a form and records its submits. */
  function mountInForm(config: PickerOptions) {
    const form = document.createElement('form');
    const onSubmit = vi.fn((event: Event) => event.preventDefault());
    form.addEventListener('submit', onSubmit);
    document.body.append(form);
    const el = mountPicker(config, form);
    return { el, onSubmit };
  }

  it.each(composingEnters)(
    'single mode ignores it (%s); a plain Enter commits',
    async (_name, init) => {
      const onChange = vi.fn();
      const { el, onSubmit } = mountInForm({
        label: 'Due',
        locale: 'en-US',
        onChange,
        textEntry: true,
      });
      const input = el.querySelector<HTMLInputElement>('[data-date-picker-input]')!;
      await type(input, '２０２６-０６');
      expect((await enter(input, init)).defaultPrevented).toBe(false);
      expect(errorNode(el)).toBeNull();
      await type(input, '２０２６-０６-２０');
      await enter(input, init);
      expect(onChange).not.toHaveBeenCalled();
      expect(onSubmit).not.toHaveBeenCalled();

      await enter(input);
      expect(onChange).toHaveBeenCalledExactlyOnceWith('2026-06-20');
      expect(onSubmit).toHaveBeenCalledTimes(1);
    }
  );

  it.each(composingEnters)(
    'range mode ignores it (%s); a plain Enter commits',
    async (_name, init) => {
      const onChange = vi.fn();
      const { el, onSubmit } = mountInForm({
        label: 'Window',
        locale: 'en-US',
        mode: 'range',
        onChange,
        textEntry: true,
      });
      const start = el.querySelector<HTMLInputElement>('[data-date-picker-input-start]')!;
      const end = el.querySelector<HTMLInputElement>('[data-date-picker-input-end]')!;
      await type(start, '２０２６-０６-０１');
      await enter(start, init);
      expect(errorNode(el)).toBeNull();
      await type(end, '２０２６-０６-２０');
      await enter(end, init);
      expect(onChange).not.toHaveBeenCalled();
      expect(onSubmit).not.toHaveBeenCalled();

      await enter(end);
      expect(onChange).toHaveBeenCalledExactlyOnceWith(['2026-06-01', '2026-06-20']);
      expect(onSubmit).toHaveBeenCalledTimes(1);
    }
  );
});

// The browser's own text field, in a form with the same buttons, says what is right.
describe('Enter goes through the default button of the form, as in a native text field', () => {
  const press = async (form: HTMLFormElement): Promise<unknown[]> => {
    const submits: unknown[] = [];
    form.addEventListener('submit', (event) => {
      event.preventDefault();
      const { submitter } = event;
      submits.push([submitter?.id, [...new FormData(form, submitter)]]);
    });
    form.querySelector('input')!.focus();
    await userEvent.keyboard('{Enter}');
    return submits;
  };

  it.each<[string, number, TemplateResult]>([
    ['no button', 1, html``],
    ['a disabled button', 0, html`<button disabled>Save</button>`],
    ['a loading button', 0, button({ label: 'Save', loading: true, type: 'submit' })],
    [
      'a button with a name and a value',
      1,
      html`<button type="button">Help</button>
        <button id="save" name="intent" value="save">Save</button>
        <button id="other" name="intent" value="other">Other</button>`,
    ],
  ])('with %s', async (_what, submits, content) => {
    document.body.innerHTML = `<form><input name="due" value="2026-06-20"><div></div></form>
      <form><sb-date-picker label="Due" name="due" value="2026-06-20" text-entry></sb-date-picker>
      <div data-buttons></div></form>`;
    const [native, own] = document.querySelectorAll('form');
    render(content, native!.querySelector('div')!);
    render(content, own!.querySelector<HTMLElement>('[data-buttons]')!);
    const expected = await press(native!);
    expect(expected).toHaveLength(submits);
    expect(await press(own!)).toEqual(expected);
  });
});
