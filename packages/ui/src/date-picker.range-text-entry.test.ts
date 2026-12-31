// Typed entry for the date picker's `mode: 'range'`, built on the single-date typed-entry contract.
// The four decisions this suite holds in place (summarized in `date-picker.ts`'s header, stated in
// full in `packages/ui/README.md`):
//
//   1. Two fields, not one, so there is no separator convention to parse, and `parseEntryText` is
//      reused verbatim per endpoint. Asserted here by the absence of any single-field parse.
//   2. Separator: none exists, by construction (decision 1). Asserted negatively: a one-field-style
//      string typed into the start box is a plain rejection, never split.
//   3. A range commits only when both endpoints parse, never as an open-ended range. A half-entered
//      range is calm on field-exit and explicit on Enter.
//   4. Typed text is never silently reordered. The calendar swaps a reversed pick; typed text is
//      rejected instead. Both halves are asserted together below: an assertion of one without the
//      other would not prove the rule is deliberate.
import './test-setup.js';
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { defineDatePicker, type DatePickerElement, type DateRange } from './date-picker.js';
import { taskEnd } from './declared.test.support.js';
import { mountPicker, type PickerOptions } from './date-picker.test.support.js';
import { descriptionIdOf } from './error-description.test.support.js';

beforeAll(() => {
  defineDatePicker();
  // The month a freshly-opened, value-less picker displays is `todayCivil()`, so the calendar
  // assertions below would silently start addressing a different grid as the wall clock moves.
  // Only `Date` is faked — nothing here depends on timers, and faking those would stall lit.
  vi.useFakeTimers({ now: new Date('2026-06-15T12:00:00Z'), toFake: ['Date'] });
});

afterAll(() => {
  vi.useRealTimers();
});

afterEach(() => {
  document.body.replaceChildren();
  document.documentElement.removeAttribute('dir');
});

interface Mounted {
  el: DatePickerElement;
  end: HTMLInputElement;
  onChange: ReturnType<typeof vi.fn>;
  start: HTMLInputElement;
  trigger: HTMLButtonElement;
}

function mountRange(overrides: PickerOptions = {}): Mounted {
  const onChange = vi.fn();
  const el = mountPicker({
    label: 'Reporting window',
    locale: 'en-US',
    mode: 'range',
    onChange,
    textEntry: true,
    ...overrides,
  });
  const start = el.querySelector<HTMLInputElement>('[data-date-picker-input-start]');
  const end = el.querySelector<HTMLInputElement>('[data-date-picker-input-end]');
  const trigger = el.querySelector<HTMLButtonElement>('[data-date-picker-trigger]');
  if (!start || !end) throw new Error('range text-entry fields not rendered');
  if (!trigger) throw new Error('date-picker trigger not rendered');
  return { el, end, onChange, start, trigger };
}

/** Live handles — lit re-renders in place, but re-query after a commit to be explicit about it. */
const startField = (el: DatePickerElement): HTMLInputElement => {
  const node = el.querySelector<HTMLInputElement>('[data-date-picker-input-start]');
  if (!node) throw new Error('start field missing');
  return node;
};
const endField = (el: DatePickerElement): HTMLInputElement => {
  const node = el.querySelector<HTMLInputElement>('[data-date-picker-input-end]');
  if (!node) throw new Error('end field missing');
  return node;
};

async function type(input: HTMLInputElement, text: string): Promise<void> {
  input.value = text;
  input.dispatchEvent(new Event('input', { bubbles: true }));
  await taskEnd();
}

/** Commit the way a keyboard user does: Enter (an explicit commit). */
async function enter(input: HTMLInputElement): Promise<void> {
  input.dispatchEvent(
    new KeyboardEvent('keydown', { bubbles: true, cancelable: true, key: 'Enter' })
  );
  await taskEnd();
}

/** Commit the way leaving a field does: the native `change` (an implicit commit). */
async function blur(input: HTMLInputElement): Promise<void> {
  input.dispatchEvent(new Event('change', { bubbles: true }));
  await taskEnd();
}

/** Type into both fields and commit explicitly, the common whole-range case. */
async function typeRange(m: Mounted, start: string, end: string): Promise<void> {
  await type(startField(m.el), start);
  await type(endField(m.el), end);
  await enter(endField(m.el));
  await taskEnd();
}

const errorFor = (el: DatePickerElement, field: string): HTMLElement | null =>
  el.querySelector(`[data-date-picker-error][data-date-picker-error-field="${field}"]`);

const dialog = (el: DatePickerElement): HTMLElement | null =>
  el.querySelector('[data-date-picker-dialog]');

const dayCellByDate = (el: DatePickerElement, date: string): HTMLElement => {
  const day = el.querySelector<HTMLElement>(`[data-date-picker-day][data-date="${date}"]`);
  if (!day) throw new Error(`day cell ${date} not rendered`);
  return day;
};

// ── AC2: typed range entry under the one-canonical-format rule ────────────────────────────────────
describe('date-picker range typed entry — two fields, one canonical format', () => {
  it('renders exactly two entry fields inside a labelled group, and no separator field', async () => {
    const { el, end, start } = mountRange();
    expect(el.querySelectorAll('[data-date-picker-input]')).toHaveLength(2);
    const group = el.querySelector('[data-date-picker-group]');
    expect(group).toHaveAttribute('role', 'group');
    // The group carries the element's `label`; each field carries its own endpoint label.
    const groupLabelId = group?.getAttribute('aria-labelledby') ?? '';
    expect(el.querySelector(`#${groupLabelId}`)?.textContent).toContain('Reporting window');
    expect(el.querySelector(`label[for="${start.id}"]`)?.textContent).toContain('Start');
    expect(el.querySelector(`label[for="${end.id}"]`)?.textContent).toContain('End');
  });

  it('commits a complete typed range on Enter without ever opening the calendar', async () => {
    const m = mountRange();
    await typeRange(m, '2026-06-20', '2026-06-26');

    expect(m.onChange).toHaveBeenCalledTimes(1);
    expect(m.onChange).toHaveBeenCalledWith(['2026-06-20', '2026-06-26']);
    expect(dialog(m.el)).toBeNull();
    expect(m.trigger).toHaveAttribute('aria-expanded', 'false');
  });

  it('commits a complete typed range when the second field is left (native change)', async () => {
    const m = mountRange();
    await type(startField(m.el), '2026-01-02');
    await type(endField(m.el), '2026-01-03');
    await blur(endField(m.el));
    expect(m.onChange).toHaveBeenCalledWith(['2026-01-02', '2026-01-03']);
  });

  it('does not re-fire onChange when a field is left again with nothing retyped', async () => {
    const m = mountRange();
    await typeRange(m, '2026-06-20', '2026-06-26');
    expect(m.onChange).toHaveBeenCalledTimes(1);
    await blur(endField(m.el));
    expect(m.onChange).toHaveBeenCalledTimes(1);
  });

  it('seeds both fields from the controlled value', async () => {
    const m = mountRange({ value: ['2026-06-20', '2026-06-26'] });
    expect(m.start.value).toBe('2026-06-20');
    expect(m.end.value).toBe('2026-06-26');
  });

  it('rejects a one-field range string outright — there is no separator convention to parse', async () => {
    // Decision 2, asserted negatively: every candidate separator a one-field design would have had
    // to adopt is simply invalid input here, and none of them is silently split.
    for (const raw of [
      '2026-06-20 – 2026-06-26',
      '2026-06-20 - 2026-06-26',
      '2026-06-20..2026-06-26',
      '2026-06-20 to 2026-06-26',
    ]) {
      const m = mountRange();
      await type(startField(m.el), raw);
      await enter(startField(m.el));
      expect(m.onChange).not.toHaveBeenCalled();
      expect(errorFor(m.el, 'start')).not.toBeNull();
      expect(startField(m.el).value).toBe(raw);
      // Nothing leaked into the other field.
      expect(endField(m.el).value).toBe('');
      document.body.replaceChildren();
    }
  });

  it('rejects the same unreadable and impossible values single typed entry rejects, per endpoint', async () => {
    const rejected = ['not a date', '2026-06', '13/01/2026', 'June 20, 2026', '2026-02-30'];
    for (const raw of rejected) {
      const m = mountRange();
      await type(startField(m.el), raw);
      await type(endField(m.el), '2026-12-31');
      await enter(endField(m.el));
      expect(m.onChange).not.toHaveBeenCalled();
      const error = errorFor(m.el, 'start');
      expect(error).not.toBeNull();
      expect(error).toHaveAttribute('role', 'alert');
      expect(startField(m.el)).toHaveAttribute('aria-invalid', 'true');
      // The rejected text stays put — never rewritten into a date for the user.
      expect(startField(m.el).value).toBe(raw);
      document.body.replaceChildren();
    }
  });

  it('flags the end field (not the start) when only the end is unparseable', async () => {
    const m = mountRange();
    await type(startField(m.el), '2026-06-20');
    await type(endField(m.el), 'nonsense');
    await enter(endField(m.el));
    expect(m.onChange).not.toHaveBeenCalled();
    expect(errorFor(m.el, 'end')).not.toBeNull();
    expect(errorFor(m.el, 'start')).toBeNull();
    expect(startField(m.el)).toHaveAttribute('aria-invalid', 'false');
    expect(endField(m.el)).toHaveAttribute('aria-invalid', 'true');
  });

  // ADR-0008's single authored validity seam, per endpoint. `aria-invalid` is the a11y-tree channel
  // (asserted immediately above); `data-invalid` is the bare-presence styling seam the field's
  // Tailwind utilities key off, so the invalid affordance survives `internals.ariaInvalid`
  // reflection (which writes no DOM attribute).
  it('mirrors per-endpoint validity onto data-invalid, and onto the host when either endpoint is invalid', async () => {
    const m = mountRange();
    await type(startField(m.el), '2026-06-20');
    await type(endField(m.el), 'nonsense');
    await enter(endField(m.el));
    expect(endField(m.el).hasAttribute('data-invalid')).toBe(true);
    expect(endField(m.el).getAttribute('data-invalid')).toBe(''); // bare presence, never ="true"
    expect(startField(m.el).hasAttribute('data-invalid')).toBe(false);
    expect(m.el.hasAttribute('data-invalid')).toBe(true);
  });

  it('drops data-invalid from both endpoints and the host while the range is valid', async () => {
    const m = mountRange();
    expect(startField(m.el).hasAttribute('data-invalid')).toBe(false);
    expect(endField(m.el).hasAttribute('data-invalid')).toBe(false);
    expect(m.el.hasAttribute('data-invalid')).toBe(false);
  });

  it('styles endpoints off data-invalid, never aria-invalid, keeping the forced-colors affordance', async () => {
    const m = mountRange();
    for (const cls of [startField(m.el).className, endField(m.el).className]) {
      expect(cls).toContain('sb:data-[invalid]:border-2');
      expect(cls).toContain('sb:data-[invalid]:border-danger');
      expect(cls).toContain('sb:forced-colors:data-[invalid]:border-dashed');
      expect(cls).not.toContain('aria-[invalid');
    }
  });

  it('recovers: a corrected endpoint commits normally after a rejected one', async () => {
    const m = mountRange();
    await type(startField(m.el), '2026-02-30');
    await type(endField(m.el), '2026-03-05');
    await enter(endField(m.el));
    expect(m.onChange).not.toHaveBeenCalled();

    await type(startField(m.el), '2026-02-28');
    await enter(startField(m.el));
    expect(m.onChange).toHaveBeenCalledTimes(1);
    expect(m.onChange).toHaveBeenCalledWith(['2026-02-28', '2026-03-05']);
    expect(errorFor(m.el, 'start')).toBeNull();
  });

  it('clears the inline error as soon as the user resumes typing (calm, not sticky)', async () => {
    const m = mountRange();
    await type(startField(m.el), 'nope');
    await type(endField(m.el), '2026-06-26');
    await enter(endField(m.el));
    expect(errorFor(m.el, 'start')).not.toBeNull();

    await type(startField(m.el), 'nope2');
    expect(errorFor(m.el, 'start')).toBeNull();
    expect(startField(m.el)).toHaveAttribute('aria-invalid', 'false');
  });
});

// ── AC3: typed and calendar-selected ranges share one commit path ─────────────────────────────────
describe('date-picker range typed entry — one canonical commit path', () => {
  it('typed and calendar-picked ranges produce byte-identical onChange arguments and state', async () => {
    const typed = mountRange();
    await typeRange(typed, '2026-06-20', '2026-06-26');

    const picked = mountRange();
    picked.trigger.click();
    await taskEnd();
    dayCellByDate(picked.el, '2026-06-20').click();
    await taskEnd();
    dayCellByDate(picked.el, '2026-06-26').click();
    await taskEnd();

    const expected: DateRange = ['2026-06-20', '2026-06-26'];
    expect(typed.onChange.mock.calls).toEqual([[expected]]);
    expect(picked.onChange.mock.calls).toEqual([[expected]]);
    // Identical observable post-commit state: both fields mirror the committed range, no errors.
    expect(startField(typed.el).value).toBe(startField(picked.el).value);
    expect(endField(typed.el).value).toBe(endField(picked.el).value);
    expect(startField(picked.el).value).toBe('2026-06-20');
    expect(endField(picked.el).value).toBe('2026-06-26');
    expect(typed.el.querySelector('[data-date-picker-error]')).toBeNull();
    expect(picked.el.querySelector('[data-date-picker-error]')).toBeNull();
    // …including the invisible half of "identical state": a commit through the shared path retires
    // the typed drafts, so neither element treats a later field-exit as new input. A typed route
    // that committed on its own (setting `#rangeValue` + calling `onChange` directly) would leave
    // the drafts standing and re-fire here; this check is what makes the shared path load-bearing.
    for (const m of [typed, picked]) {
      await blur(startField(m.el));
      await blur(endField(m.el));
      expect(m.onChange).toHaveBeenCalledTimes(1);
    }
  });

  it('a preset commits through the same path and mirrors into both fields', async () => {
    const m = mountRange({
      presets: [{ label: 'Fixed window', range: ['2026-06-20', '2026-06-26'] }],
    });
    m.trigger.click();
    await taskEnd();
    m.el.querySelector<HTMLButtonElement>('[data-date-picker-preset]')?.click();
    await taskEnd();
    expect(m.onChange).toHaveBeenCalledWith(['2026-06-20', '2026-06-26']);
    expect(startField(m.el).value).toBe('2026-06-20');
    expect(endField(m.el).value).toBe('2026-06-26');
  });

  it('clearing via emptied fields and via the Clear control both commit null', async () => {
    const seeded: DateRange = ['2026-06-20', '2026-06-26'];
    const typed = mountRange({ value: seeded });
    await type(startField(typed.el), '');
    await type(endField(typed.el), '');
    await enter(endField(typed.el));

    const cleared = mountRange({ value: seeded });
    cleared.trigger.click();
    await taskEnd();
    cleared.el.querySelector<HTMLButtonElement>('[data-date-picker-clear]')?.click();
    await taskEnd();

    expect(typed.onChange.mock.calls).toEqual([[['', '']]]);
    expect(cleared.onChange.mock.calls).toEqual([[['', '']]]);
    expect(startField(typed.el).value).toBe('');
    expect(endField(typed.el).value).toBe('');
    expect(startField(cleared.el).value).toBe('');
    expect(endField(cleared.el).value).toBe('');
  });

  it('the Clear control also drops an in-flight typed draft', async () => {
    const m = mountRange({ value: ['2026-06-20', '2026-06-26'] });
    await type(startField(m.el), '2026-01-01');
    m.trigger.click();
    await taskEnd();
    m.el.querySelector<HTMLButtonElement>('[data-date-picker-clear]')?.click();
    await taskEnd();
    expect(startField(m.el).value).toBe('');
  });
});

// ── Decision 3: partial-range commit semantics ────────────────────────────────────────────────────
describe('date-picker range typed entry — partial ranges never commit', () => {
  it('a valid start with an empty end commits nothing and stays silent on field-exit', async () => {
    const m = mountRange();
    await type(startField(m.el), '2026-06-20');
    await blur(startField(m.el));
    expect(m.onChange).not.toHaveBeenCalled();
    // Calm: moving between the two fields of a half-entered range is not an error state.
    expect(m.el.querySelector('[data-date-picker-error]')).toBeNull();
    expect(startField(m.el)).toHaveAttribute('aria-invalid', 'false');
    // The typed start is preserved for the user to finish.
    expect(startField(m.el).value).toBe('2026-06-20');
  });

  it('the same half-entered range names the missing endpoint on an EXPLICIT commit', async () => {
    const m = mountRange();
    await type(startField(m.el), '2026-06-20');
    await enter(startField(m.el));
    expect(m.onChange).not.toHaveBeenCalled();
    const error = errorFor(m.el, 'end');
    expect(error).not.toBeNull();
    expect(error?.textContent).toContain('both a start and an end date');
    expect(endField(m.el)).toHaveAttribute('aria-invalid', 'true');
    // Negative control: the endpoint that is filled is not implicated.
    expect(errorFor(m.el, 'start')).toBeNull();
  });

  it('never emits an open-ended range: a listener only ever sees two dates or none', async () => {
    const m = mountRange();
    await type(startField(m.el), '2026-06-20');
    await enter(startField(m.el));
    await type(endField(m.el), '2026-06-26');
    await enter(endField(m.el));
    expect(m.onChange.mock.calls).toEqual([[['2026-06-20', '2026-06-26']]]);
  });

  it('an unparseable endpoint is still flagged on field-exit — only MISSING is held silent', async () => {
    const m = mountRange();
    await type(startField(m.el), 'nonsense');
    await blur(startField(m.el));
    expect(errorFor(m.el, 'start')).not.toBeNull();
  });

  it('a typed start seeds the calendar anchor, so one click completes the range', async () => {
    const m = mountRange();
    await type(startField(m.el), '2026-06-20');
    await blur(startField(m.el));
    m.trigger.click();
    await taskEnd();
    // The typed start shows as the in-progress endpoint, exactly like a first calendar click.
    expect(dayCellByDate(m.el, '2026-06-20')).toHaveAttribute('data-selected');
    dayCellByDate(m.el, '2026-06-26').click();
    await taskEnd();
    expect(m.onChange).toHaveBeenCalledWith(['2026-06-20', '2026-06-26']);
  });

  it('a first calendar click fills the start field before the range is complete', async () => {
    const m = mountRange();
    m.trigger.click();
    await taskEnd();
    dayCellByDate(m.el, '2026-06-20').click();
    await taskEnd();
    expect(m.onChange).not.toHaveBeenCalled();
    expect(startField(m.el).value).toBe('2026-06-20');
    expect(endField(m.el).value).toBe('');
    // Negative control: still open, awaiting the second endpoint (the two-click flow).
    expect(dialog(m.el)).not.toBeNull();
  });
});

// ── Decision 4: reversed order ────────────────────────────────────────────────────────────────────
describe('date-picker range typed entry — reversed order is rejected, not swapped', () => {
  it('rejects a typed start after a typed end, committing nothing and rewriting nothing', async () => {
    const m = mountRange();
    await typeRange(m, '2026-06-26', '2026-06-20');
    expect(m.onChange).not.toHaveBeenCalled();
    const error = errorFor(m.el, 'range');
    expect(error).not.toBeNull();
    expect(error).toHaveAttribute('role', 'alert');
    expect(error?.textContent).toContain('on or after the start date');
    // Neither field's text was reordered under the user.
    expect(startField(m.el).value).toBe('2026-06-26');
    expect(endField(m.el).value).toBe('2026-06-20');
    // Both endpoints are implicated: the fault is in the pair, not in either value.
    expect(startField(m.el)).toHaveAttribute('aria-invalid', 'true');
    expect(endField(m.el)).toHaveAttribute('aria-invalid', 'true');
  });

  it('the CALENDAR silently swaps a reversed pick', async () => {
    // The other half of decision 4: the asymmetry is deliberate, so both halves are asserted here.
    // A click supplies its endpoint with the resulting range shaded in front of the user; typed
    // text asserts an ordering in two labelled boxes.
    const m = mountRange();
    m.trigger.click();
    await taskEnd();
    dayCellByDate(m.el, '2026-06-26').click();
    await taskEnd();
    dayCellByDate(m.el, '2026-06-20').click();
    await taskEnd();
    expect(m.onChange).toHaveBeenCalledWith(['2026-06-20', '2026-06-26']);
  });

  it('accepts an equal start and end (a single-day range is not reversed)', async () => {
    const m = mountRange();
    await typeRange(m, '2026-06-20', '2026-06-20');
    expect(m.onChange).toHaveBeenCalledWith(['2026-06-20', '2026-06-20']);
  });

  it('honours a caller-supplied reversed-range message', async () => {
    const m = mountRange();
    m.el.messages = { reversedRange: 'The window runs forwards.' };
    await typeRange(m, '2026-06-26', '2026-06-20');
    expect(errorFor(m.el, 'range')?.textContent).toContain('The window runs forwards.');
  });
});

// ── AC4: min/max extended to range mode ───────────────────────────────────────────────────────────
describe('date-picker range typed entry — min/max apply to both endpoints', () => {
  const bounds = { max: '2026-06-30', min: '2026-06-01' } as const;

  it('accepts a range sitting exactly on both inclusive boundaries', async () => {
    const m = mountRange(bounds);
    await typeRange(m, '2026-06-01', '2026-06-30');
    expect(m.onChange).toHaveBeenCalledWith(['2026-06-01', '2026-06-30']);
  });

  it('rejects a start before min and an end after max, naming the offending endpoint', async () => {
    const low = mountRange(bounds);
    await typeRange(low, '2026-05-31', '2026-06-10');
    expect(low.onChange).not.toHaveBeenCalled();
    expect(errorFor(low.el, 'start')?.textContent ?? '').toContain('Jun 1, 2026');
    expect(errorFor(low.el, 'end')).toBeNull();

    const high = mountRange(bounds);
    await typeRange(high, '2026-06-10', '2026-07-01');
    expect(high.onChange).not.toHaveBeenCalled();
    expect(errorFor(high.el, 'end')?.textContent ?? '').toContain('Jun 30, 2026');
    expect(errorFor(high.el, 'start')).toBeNull();
  });

  it('marks out-of-bounds calendar days aria-disabled and refuses to commit them in range mode', async () => {
    const m = mountRange(bounds);
    m.trigger.click();
    await taskEnd();
    const outside = dayCellByDate(m.el, '2026-07-01');
    expect(outside).toHaveAttribute('aria-disabled', 'true');
    outside.click();
    await taskEnd();
    expect(startField(m.el).value).toBe('');

    // Negative control: an in-bounds sibling in the same open grid still anchors and commits.
    dayCellByDate(m.el, '2026-06-10').click();
    await taskEnd();
    dayCellByDate(m.el, '2026-06-20').click();
    await taskEnd();
    expect(m.onChange).toHaveBeenCalledWith(['2026-06-10', '2026-06-20']);
  });

  it('leaves every day enabled when no bounds are configured (negative control)', async () => {
    const m = mountRange();
    m.trigger.click();
    await taskEnd();
    expect(m.el.querySelectorAll('[data-date-picker-day][aria-disabled="true"]')).toHaveLength(0);
  });
});

// ── AC6: accessible hint / error relationships ────────────────────────────────────────────────────
describe('date-picker range typed entry — hint and error associations', () => {
  it('renders one shared visible format hint and points BOTH fields at it', async () => {
    const m = mountRange();
    const hint = m.el.querySelector<HTMLElement>('[data-date-picker-hint]');
    expect(hint).not.toBeNull();
    expect(hint?.textContent).toContain('YYYY-MM-DD');
    expect(hint?.className ?? '').not.toContain('sb:sr-only');
    expect((m.start.getAttribute('aria-describedby') ?? '').split(' ')).toContain(hint?.id);
    expect((m.end.getAttribute('aria-describedby') ?? '').split(' ')).toContain(hint?.id);
  });

  it('associates a per-endpoint error with only that endpoint, hint first, keeping describedBy', async () => {
    const m = mountRange({ describedby: 'outer-help' });
    await type(startField(m.el), 'nonsense');
    await type(endField(m.el), '2026-06-26');
    await enter(endField(m.el));

    const hintId = m.el.querySelector('[data-date-picker-hint]')?.id ?? '';
    const startErrorId = descriptionIdOf(errorFor(m.el, 'start'));
    expect(startErrorId).not.toBe('');
    const startIds = (startField(m.el).getAttribute('aria-describedby') ?? '').split(' ');
    expect(startIds).toContain('outer-help');
    expect(startIds).toContain(hintId);
    expect(startIds).toContain(startErrorId);
    expect(startIds.indexOf(hintId)).toBeLessThan(startIds.indexOf(startErrorId));
    // The healthy endpoint is not described by the other one's error.
    expect((endField(m.el).getAttribute('aria-describedby') ?? '').split(' ')).not.toContain(
      startErrorId
    );
  });

  it('associates the pair-level reversed-order error with BOTH fields', async () => {
    const m = mountRange();
    await typeRange(m, '2026-06-26', '2026-06-20');
    const pairErrorId = descriptionIdOf(errorFor(m.el, 'range'));
    expect(pairErrorId).not.toBe('');
    expect((startField(m.el).getAttribute('aria-describedby') ?? '').split(' ')).toContain(
      pairErrorId
    );
    expect((endField(m.el).getAttribute('aria-describedby') ?? '').split(' ')).toContain(
      pairErrorId
    );
  });

  it('renders a static caller-supplied errorMessage while invalid, without any typing', async () => {
    const m = mountRange({ errorMessage: 'Outside the reporting period.', invalid: true });
    expect(errorFor(m.el, 'range')?.textContent).toContain('Outside the reporting period.');
    expect(m.start).toHaveAttribute('aria-invalid', 'true');
    expect(m.end).toHaveAttribute('aria-invalid', 'true');
  });

  it('accepts caller-supplied endpoint labels, hint and incomplete-range copy', async () => {
    const m = mountRange({ endLabel: 'Hasta', startLabel: 'Desde' });
    m.el.messages = {
      formatHint: 'Año-Mes-Día (YYYY-MM-DD)',
      incompleteRange: 'Ambas fechas, por favor.',
    };
    await m.el.updateComplete;
    expect(m.el.querySelector(`label[for="${m.start.id}"]`)?.textContent).toContain('Desde');
    expect(m.el.querySelector(`label[for="${m.end.id}"]`)?.textContent).toContain('Hasta');
    expect(m.el.querySelector('[data-date-picker-hint]')?.textContent).toContain('Año-Mes-Día');
    await type(startField(m.el), '2026-06-20');
    await enter(startField(m.el));
    expect(errorFor(m.el, 'end')?.textContent).toContain('Ambas fechas, por favor.');
  });

  it('keeps the group label in the accessibility tree while visually hiding it under hideLabel', async () => {
    const m = mountRange({ hideLabel: true });
    const group = m.el.querySelector('[data-date-picker-group]');
    const labelId = group?.getAttribute('aria-labelledby') ?? '';
    const label = m.el.querySelector(`#${labelId}`);
    expect(label?.textContent).toContain('Reporting window');
    expect(label?.className ?? '').toContain('sb:sr-only');
  });

  it('disables both fields and the trigger when disabled', async () => {
    const m = mountRange({ disabled: true });
    expect(m.start.disabled).toBe(true);
    expect(m.end.disabled).toBe(true);
    expect(m.trigger.disabled).toBe(true);
  });
});

// ── AC5: the two-click flow and the live region still hold ────────────────────────────────────────
describe('date-picker range typed entry — two-click flow and live region', () => {
  it('keeps the aria-live range announcement after a TYPED commit', async () => {
    const m = mountRange();
    await typeRange(m, '2026-06-20', '2026-06-26');
    m.trigger.click();
    await taskEnd();
    const announcement = m.el.querySelector<HTMLElement>('[data-date-picker-range-announcement]');
    expect(announcement).not.toBeNull();
    expect(announcement).toHaveAttribute('aria-live', 'polite');
    expect(announcement?.textContent).toContain('Selected range');
  });

  it('Alt+ArrowDown opens the calendar from either field; plain ArrowDown does not', async () => {
    for (const which of ['start', 'end'] as const) {
      const m = mountRange();
      const field = which === 'start' ? startField(m.el) : endField(m.el);
      field.dispatchEvent(
        new KeyboardEvent('keydown', { bubbles: true, cancelable: true, key: 'ArrowDown' })
      );
      await taskEnd();
      expect(dialog(m.el)).toBeNull();
      field.dispatchEvent(
        new KeyboardEvent('keydown', {
          altKey: true,
          bubbles: true,
          cancelable: true,
          key: 'ArrowDown',
        })
      );
      await taskEnd();
      expect(dialog(m.el)).not.toBeNull();
      document.body.replaceChildren();
    }
  });

  it('the two-click flow commits and closes, returning focus to the trigger', async () => {
    const m = mountRange();
    m.trigger.click();
    await taskEnd();
    dayCellByDate(m.el, '2026-06-20').click();
    await taskEnd();
    expect(dialog(m.el)).not.toBeNull();
    dayCellByDate(m.el, '2026-06-26').click();
    await taskEnd();
    expect(dialog(m.el)).toBeNull();
    expect(document.activeElement).toBe(m.el.querySelector('[data-date-picker-trigger]'));
  });

  it('inverts the grid arrows under dir=rtl in range typed-entry mode too', async () => {
    document.documentElement.setAttribute('dir', 'rtl');
    const m = mountRange({ value: ['2026-06-17', '2026-06-26'] });
    m.trigger.click();
    await taskEnd();
    const focused = m.el.querySelector<HTMLElement>('[data-date-picker-day][tabindex="0"]');
    focused?.dispatchEvent(new KeyboardEvent('keydown', { bubbles: true, key: 'ArrowLeft' }));
    await taskEnd();
    expect(m.el.querySelector('[data-date-picker-day][tabindex="0"]')).toHaveAttribute(
      'data-date',
      '2026-06-18'
    );
    // Negative control: the block axis does not invert.
    m.el
      .querySelector<HTMLElement>('[data-date-picker-day][tabindex="0"]')
      ?.dispatchEvent(new KeyboardEvent('keydown', { bubbles: true, key: 'ArrowDown' }));
    await taskEnd();
    expect(m.el.querySelector('[data-date-picker-day][tabindex="0"]')).toHaveAttribute(
      'data-date',
      '2026-06-25'
    );
  });
});

// ── Range without textEntry, and single-mode entry ────────────────────────────────────────────────
describe('date-picker range without textEntry, and single-mode entry', () => {
  it('renders no entry fields, no hint, and keeps the value-bearing trigger', () => {
    const el = mountPicker({
      label: 'Reporting window',
      locale: 'en-US',
      mode: 'range',
      value: ['2026-06-20', '2026-06-26'],
    });
    expect(el.querySelector('[data-date-picker-input]')).toBeNull();
    expect(el.querySelector('[data-date-picker-group]')).toBeNull();
    expect(el.querySelector('[data-date-picker-hint]')).toBeNull();
    expect(el.querySelector('[data-date-picker-error]')).toBeNull();
    const trigger = el.querySelector<HTMLButtonElement>('[data-date-picker-trigger]');
    expect(trigger?.textContent).toContain('Jun 20, 2026');
    expect(trigger?.textContent).toContain('Jun 26, 2026');
  });

  it('single mode renders one input, no start/end split', () => {
    const el = mountPicker({
      label: 'Checkpoint date',
      locale: 'en-US',
      textEntry: true,
      value: '2026-06-20',
    });
    expect(el.querySelectorAll('[data-date-picker-input]')).toHaveLength(1);
    expect(el.querySelector('[data-date-picker-input-start]')).toBeNull();
    expect(el.querySelector('[data-date-picker-group]')).toBeNull();
  });
});
