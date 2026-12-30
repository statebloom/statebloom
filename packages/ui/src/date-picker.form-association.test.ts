// `sb-date-picker` is form-associated. A named picker contributes its committed value to the form
// (a single date as `name`, a range as `name-start` / `name-end`), never the text it rejected; it
// restores its initial value on form reset and honours form-level disabling.
//
// jsdom implements `attachInternals()` but not `setFormValue`/`setValidity`, so `new FormData(form)`
// cannot see a form-associated element here (same limitation noted in switch.a11y.test.ts). The
// internals are replaced with a recorder, and assertions are made on what the picker hands them:
// exactly the values a real browser folds into `FormData` and constraint validation.
import './test-setup.js';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { defineDatePicker, type DatePickerElement } from './date-picker.js';
import { taskEnd } from './declared.test.support.js';
import { mountPicker, type PickerOptions } from './date-picker.test.support.js';
import { ownState } from './form.test.support.js';

interface RecordedInternals {
  message: string;
  state?: File | FormData | string | null | undefined;
  valid: boolean;
  value: File | FormData | string | null;
}

const recorded = new WeakMap<HTMLElement, RecordedInternals>();

beforeAll(() => {
  defineDatePicker();
});

beforeEach(() => {
  vi.spyOn(HTMLElement.prototype, 'attachInternals').mockImplementation(function (
    this: HTMLElement
  ) {
    const state: RecordedInternals = { message: '', valid: true, value: null };
    recorded.set(this, state);
    return {
      form: this.closest('form'),
      setFormValue: (
        value: File | FormData | string | null,
        restorable?: File | FormData | string | null
      ): void => {
        state.value = value;
        state.state = ownState(restorable);
      },
      setValidity: (flags?: ValidityStateFlags, message?: string): void => {
        state.valid = !Object.values(flags ?? {}).some(Boolean);
        state.message = message ?? '';
      },
    } as unknown as ElementInternals;
  });
});

afterEach(() => {
  document.body.replaceChildren();
  vi.restoreAllMocks();
});

function mountDate(config: PickerOptions): DatePickerElement {
  const form = document.createElement('form');
  // Enter commits call `requestSubmit()`, which a real engine answers by navigating the test frame.
  form.addEventListener('submit', (event) => event.preventDefault());
  document.body.append(form);
  const el = mountPicker(config, form);
  return el;
}

function state(el: DatePickerElement): RecordedInternals {
  const internals = recorded.get(el);
  if (!internals) throw new Error('attachInternals was never called');
  return internals;
}

function entries(el: DatePickerElement): Array<[string, string]> {
  const value = state(el).value;
  if (Object.prototype.toString.call(value) !== '[object FormData]') {
    throw new Error('expected a FormData form value');
  }
  const form = value as FormData;
  return [...form.entries()].map(([name, entry]) => [name, String(entry)]);
}

async function typeInto(input: HTMLInputElement, value: string): Promise<void> {
  input.value = value;
  input.dispatchEvent(new Event('input', { bubbles: true }));
  await taskEnd();
}

async function keydown(target: Element, key: string): Promise<void> {
  target.dispatchEvent(new KeyboardEvent('keydown', { bubbles: true, cancelable: true, key }));
  await taskEnd();
}

/** Enable or disable the `<fieldset>` around `el`, and put it into one first if it is in none. */
async function setFieldsetDisabled(el: HTMLElement, disabled: boolean): Promise<void> {
  let fieldset = el.closest('fieldset');
  if (fieldset === null) {
    fieldset = document.createElement('fieldset');
    el.replaceWith(fieldset);
    fieldset.append(el);
  }
  fieldset.disabled = disabled;
  await taskEnd();
}

describe('DatePicker form association', () => {
  it('a named picker-only date picker submits its committed value under `name`', () => {
    const el = mountDate({ label: 'Due', locale: 'en-US', name: 'due', value: '2026-06-10' });
    expect(el.getAttribute('name')).toBe('due');
    expect(state(el).value).toBe('2026-06-10');
  });

  it('picking a day updates the submitted value; clearing submits the empty string', async () => {
    const el = mountDate({ label: 'Due', locale: 'en-US', name: 'due', value: '2026-06-10' });
    el.querySelector<HTMLButtonElement>('[data-date-picker-trigger]')?.click();
    await taskEnd();
    el.querySelector<HTMLElement>('[data-date="2026-06-15"]')?.click();
    await taskEnd();
    expect(state(el).value).toBe('2026-06-15');
    el.querySelector<HTMLButtonElement>('[data-date-picker-trigger]')?.click();
    await taskEnd();
    el.querySelector<HTMLButtonElement>('[data-date-picker-clear]')?.click();
    await taskEnd();
    expect(state(el).value).toBe('');
  });

  it('a range picker submits `name-start` / `name-end` (empty strings while unset)', async () => {
    const el = mountDate({
      label: 'Window',
      locale: 'en-US',
      mode: 'range',
      name: 'window',
      value: ['2026-06-10', '2026-06-20'],
    });
    expect(entries(el)).toEqual([
      ['window-start', '2026-06-10'],
      ['window-end', '2026-06-20'],
    ]);
    Object.assign(el, {
      label: 'Window',
      locale: 'en-US',
      mode: 'range',
      name: 'window',
      value: ['', ''],
    });
    await taskEnd();
    expect(entries(el)).toEqual([
      ['window-start', ''],
      ['window-end', ''],
    ]);
  });

  it.each(['2026-02-31', '2026-04-31', '2025-02-29'])(
    'reads the impossible date %s as empty',
    (impossible) => {
      const shared = { label: 'Due', locale: 'en-US', name: 'due', textEntry: true } as const;
      const single = mountDate({ ...shared, value: impossible });
      expect(state(single).value).toBe('');
      expect(single.querySelector<HTMLInputElement>('[data-date-picker-input]')?.value).toBe('');

      for (const value of [
        ['2024-01-10', impossible],
        [impossible, '2026-12-10'],
      ] as const) {
        const range = mountDate({ ...shared, mode: 'range', value });
        expect(entries(range)).toEqual([
          ['due-start', ''],
          ['due-end', ''],
        ]);
      }
    }
  );

  it('keeps a configured leap day', () => {
    const el = mountDate({ label: 'Due', locale: 'en-US', name: 'due', value: '2024-02-29' });
    expect(state(el).value).toBe('2024-02-29');
  });

  it('the typed text fields of a named picker carry no `name`', () => {
    const single = mountDate({
      label: 'Due',
      locale: 'en-US',
      name: 'due',
      textEntry: true,
      value: '2026-06-10',
    });
    expect(single.querySelector('[data-date-picker-input]')?.hasAttribute('name')).toBe(false);
    const range = mountDate({
      label: 'Window',
      locale: 'en-US',
      mode: 'range',
      name: 'window',
      textEntry: true,
    });
    for (const input of range.querySelectorAll('[data-date-picker-input]')) {
      expect(input.hasAttribute('name')).toBe(false);
    }
  });

  it('a rejected typed date is never the submitted value and marks the field invalid', async () => {
    const el = mountDate({
      label: 'Due',
      locale: 'en-US',
      name: 'due',
      textEntry: true,
      value: '2026-06-10',
    });
    const input = el.querySelector<HTMLInputElement>('[data-date-picker-input]');
    if (!input) throw new Error('input not rendered');
    await typeInto(input, '2026-02-30');
    await keydown(input, 'Enter');
    expect(state(el).value).toBe('2026-06-10');
    expect(state(el).valid).toBe(false);
    expect(state(el).message).not.toBe('');
    await typeInto(input, '2026-07-01');
    await keydown(input, 'Enter');
    expect(state(el).value).toBe('2026-07-01');
    expect(state(el).valid).toBe(true);
  });

  it('a rejected typed range is not submitted and marks the field invalid', async () => {
    const el = mountDate({
      label: 'Window',
      locale: 'en-US',
      mode: 'range',
      name: 'window',
      textEntry: true,
      value: ['2026-06-10', '2026-06-20'],
    });
    const start = el.querySelector<HTMLInputElement>('[data-date-picker-input-start]');
    if (!start) throw new Error('input not rendered');
    await typeInto(start, '2026-07-30'); // after the committed end → reversed pair
    await keydown(start, 'Enter');
    expect(entries(el)).toEqual([
      ['window-start', '2026-06-10'],
      ['window-end', '2026-06-20'],
    ]);
    expect(state(el).valid).toBe(false);
  });

  it('form reset restores the initial value, the field text, without a callback', async () => {
    const onChange = vi.fn();
    const el = mountDate({
      label: 'Due',
      locale: 'en-US',
      name: 'due',
      onChange,
      textEntry: true,
      defaultValue: '2026-06-10',
    });
    const input = el.querySelector<HTMLInputElement>('[data-date-picker-input]');
    if (!input) throw new Error('input not rendered');
    await typeInto(input, '2026-07-01');
    await keydown(input, 'Enter');
    await typeInto(input, '2026-13-45');
    await keydown(input, 'Enter');
    onChange.mockClear();
    el.closest('form')?.reset();
    await taskEnd(); // jsdom resets the light-DOM text control natively…
    el.formResetCallback();
    await taskEnd(); // …and a real browser then runs the callback
    expect(input.value).toBe('2026-06-10');
    expect(state(el).value).toBe('2026-06-10');
    expect(state(el).valid).toBe(true);
    expect(onChange).not.toHaveBeenCalled(); // neither reset nor restore is a user's change
  });

  it('form reset restores an initial range', async () => {
    const onChange = vi.fn();
    const el = mountDate({
      label: 'Window',
      locale: 'en-US',
      mode: 'range',
      name: 'window',
      onChange,
      defaultValue: ['2026-06-10', '2026-06-20'],
    });
    el.querySelector<HTMLButtonElement>('[data-date-picker-trigger]')?.click();
    await taskEnd();
    el.querySelector<HTMLElement>('[data-date="2026-06-15"]')?.click();
    await taskEnd();
    el.querySelector<HTMLElement>('[data-date="2026-06-18"]')?.click();
    await taskEnd();
    onChange.mockClear();
    el.formResetCallback();
    await taskEnd();
    expect(entries(el)).toEqual([
      ['window-start', '2026-06-10'],
      ['window-end', '2026-06-20'],
    ]);
    expect(onChange).not.toHaveBeenCalled(); // neither reset nor restore is a user's change
  });

  it('formDisabledCallback disables the controls and closes an open calendar', async () => {
    const el = mountDate({ label: 'Due', locale: 'en-US', name: 'due', value: '2026-06-10' });
    el.querySelector<HTMLButtonElement>('[data-date-picker-trigger]')?.click();
    await taskEnd();
    expect(el.querySelector('[data-date-picker-dialog]')).not.toBeNull();
    await setFieldsetDisabled(el, true);
    expect(el.querySelector('[data-date-picker-dialog]')).toBeNull();
    expect(el.querySelector<HTMLButtonElement>('[data-date-picker-trigger]')?.disabled).toBe(true);
    await setFieldsetDisabled(el, false);
    expect(el.querySelector<HTMLButtonElement>('[data-date-picker-trigger]')?.disabled).toBe(false);
  });
});

describe('DatePicker form state restore', () => {
  const single = { label: 'Due', locale: 'en-US', name: 'due', value: '2026-06-10' } as const;
  const range = {
    label: 'Window',
    locale: 'en-US',
    mode: 'range',
    name: 'window',
    value: ['2026-06-10', '2026-06-20'],
  } as const;

  it('stores the value as state, also while disabled or unnamed', () => {
    expect(state(mountDate({ ...single, disabled: true })).state).toBe('2026-06-10');
    const unnamed = mountDate({ label: 'W', locale: 'en-US', mode: 'range', value: range.value });
    expect(state(unnamed).state).toBe('["2026-06-10","2026-06-20"]');
  });

  it('restores a single date, rewrites the typed text, and keeps reset', async () => {
    const onChange = vi.fn();
    const el = mountDate({
      ...single,
      defaultValue: single.value,
      onChange,
      value: undefined,
      textEntry: true,
    });
    const input = el.querySelector<HTMLInputElement>('[data-date-picker-input]');
    if (!input) throw new Error('input not rendered');
    await typeInto(input, 'junk');
    el.formStateRestoreCallback('2026-07-01', 'restore');
    await taskEnd();
    expect(input.value).toBe('2026-07-01');
    expect(state(el).value).toBe('2026-07-01');
    expect(onChange).not.toHaveBeenCalled(); // neither reset nor restore is a user's change
    el.formStateRestoreCallback('', 'restore');
    await taskEnd();
    expect(state(el).value).toBe('');
    el.formResetCallback();
    await taskEnd();
    expect(state(el).value).toBe('2026-06-10');
  });

  it('typed fields take the configured autocomplete, and `off` without one', () => {
    const tokens = (el: DatePickerElement): (string | null)[] =>
      [...el.querySelectorAll('[data-date-picker-input]')].map((input) =>
        input.getAttribute('autocomplete')
      );
    expect(tokens(mountDate({ ...single, textEntry: true }))).toEqual(['off']);
    expect(tokens(mountDate({ ...single, autocomplete: 'bday', textEntry: true }))).toEqual([
      'bday',
    ]);
    expect(tokens(mountDate({ ...range, textEntry: true }))).toEqual(['off', 'off']);
    expect(tokens(mountDate({ ...range, autocomplete: 'on', textEntry: true }))).toEqual([
      'on',
      'on',
    ]);
  });

  it('a secret autocomplete token stores no restorable state and ignores a restored one', async () => {
    const el = mountDate({ ...single, autocomplete: 'one-time-code', textEntry: true });
    expect(state(el).state).toBeNull();
    expect(state(el).value).toBe('2026-06-10');
    el.formStateRestoreCallback('2026-07-01', 'restore');
    await taskEnd();
    expect(state(el).value).toBe('2026-06-10');
  });

  it('stays secret after the page removes the autocomplete token', async () => {
    const el = mountDate({ ...single, autocomplete: 'one-time-code', textEntry: true });
    el.autocomplete = undefined;
    await taskEnd();
    expect(state(el)).toMatchObject({ state: null, value: '2026-06-10' });
    el.formStateRestoreCallback('2026-07-01', 'restore');
    await taskEnd();
    expect(state(el).value).toBe('2026-06-10');
  });

  it('restores a range into a disabled picker, and a cleared one', async () => {
    const el = mountDate({ ...range, disabled: true });
    el.formStateRestoreCallback('["2026-07-01","2026-07-05"]', 'restore');
    await taskEnd();
    expect(state(el).state).toBe('["2026-07-01","2026-07-05"]');
    el.formStateRestoreCallback('["",""]', 'restore');
    await taskEnd();
    expect(state(el).state).toBe('["",""]');
  });

  it.each([null, 'nope', '2026-02-30', '2026-09-01', '["2026-06-11","2026-06-12"]'])(
    'single mode ignores %s',
    async (restored) => {
      const el = mountDate({
        ...single,
        defaultValue: single.value,
        max: '2026-08-01',
        value: undefined,
      });
      el.formStateRestoreCallback(restored, 'restore');
      await taskEnd();
      expect(state(el).value).toBe('2026-06-10');
    }
  );

  it.each([
    '',
    '2026-07-01',
    '["2026-07-01"]',
    '[1,2]',
    '["2026-07-01","2026-09-01"]',
    '{"start":"2026-07-01"}',
  ])('range mode ignores %s', async (restored) => {
    const el = mountDate({
      ...range,
      defaultValue: range.value,
      max: '2026-08-01',
      value: undefined,
    });
    el.formStateRestoreCallback(restored, 'restore');
    await taskEnd();
    expect(entries(el)).toEqual([
      ['window-start', '2026-06-10'],
      ['window-end', '2026-06-20'],
    ]);
  });
});

/** Click the control matching `selector`, failing when it is not rendered. */
async function press(el: DatePickerElement, selector: string): Promise<void> {
  const target = el.querySelector<HTMLElement>(selector);
  if (!target) throw new Error(`${selector} not rendered`);
  target.click();
  await taskEnd();
}

async function enter(el: DatePickerElement, selector: string, text: string): Promise<void> {
  const input = el.querySelector<HTMLInputElement>(selector);
  if (!input) throw new Error(`${selector} not rendered`);
  await typeInto(input, text);
  await keydown(input, 'Enter');
  await taskEnd();
}

describe('DatePicker form state inside a change listener', () => {
  /** What the form would post and validate at the moment `change` is heard. */
  interface Seen {
    readonly arg: unknown;
    readonly state: unknown;
    readonly valid: boolean;
    readonly value: unknown;
  }

  function capture(el: () => DatePickerElement, seen: Seen[]): (arg: unknown) => void {
    return (arg) => {
      const now = state(el());
      seen.push({
        arg,
        state: now.state,
        valid: now.valid,
        value: typeof now.value === 'string' ? now.value : entries(el()),
      });
    };
  }

  function mountSingle(seen: Seen[]): DatePickerElement {
    const el: DatePickerElement = mountDate({
      label: 'Due',
      locale: 'en-US',
      name: 'due',
      onChange: capture(() => el, seen),
      textEntry: true,
      value: '2026-06-10',
    });
    return el;
  }

  function mountRange(seen: Seen[]): DatePickerElement {
    const el: DatePickerElement = mountDate({
      label: 'Window',
      locale: 'en-US',
      mode: 'range',
      name: 'window',
      onChange: capture(() => el, seen),
      presets: [{ label: 'First week', range: ['2026-06-01', '2026-06-07'] }],
      textEntry: true,
      value: ['2026-06-10', '2026-06-20'],
    });
    return el;
  }

  const single = (value: string): Seen => ({ arg: value, state: value, valid: true, value });
  const range = (start: string, end: string): Seen => ({
    arg: [start, end],
    state: JSON.stringify([start, end]),
    valid: true,
    value: [
      ['window-start', start],
      ['window-end', end],
    ],
  });

  const singleActions: ReadonlyArray<[string, string, (el: DatePickerElement) => Promise<void>]> = [
    ['typed date', '2026-06-20', (el) => enter(el, '[data-date-picker-input]', '2026-06-20')],
    ['typed empty field', '', (el) => enter(el, '[data-date-picker-input]', '')],
    [
      'calendar day',
      '2026-06-15',
      async (el) => {
        await press(el, '[data-date-picker-trigger]');
        await press(el, '[data-date="2026-06-15"]');
      },
    ],
    [
      'Clear button',
      '',
      async (el) => {
        await press(el, '[data-date-picker-trigger]');
        await press(el, '[data-date-picker-clear]');
      },
    ],
  ];

  it.each(singleActions)('single: %s', async (_route, value, act) => {
    const seen: Seen[] = [];
    const el = mountSingle(seen);
    // A refused entry first, so the commit also has a validity verdict to retract.
    await enter(el, '[data-date-picker-input]', '2026-02-31');
    await act(el);
    expect(seen).toEqual([single(value)]);
  });

  const rangeActions: ReadonlyArray<
    [string, string, string, (el: DatePickerElement) => Promise<void>]
  > = [
    [
      'typed pair',
      '2026-07-01',
      '2026-07-05',
      async (el) => {
        const start = el.querySelector<HTMLInputElement>('[data-date-picker-input-start]');
        if (!start) throw new Error('input not rendered');
        await typeInto(start, '2026-07-01');
        await enter(el, '[data-date-picker-input-end]', '2026-07-05');
      },
    ],
    [
      'typed empty fields',
      '',
      '',
      async (el) => {
        const start = el.querySelector<HTMLInputElement>('[data-date-picker-input-start]');
        if (!start) throw new Error('input not rendered');
        await typeInto(start, '');
        await enter(el, '[data-date-picker-input-end]', '');
      },
    ],
    [
      'two day picks',
      '2026-06-15',
      '2026-06-18',
      async (el) => {
        await press(el, '[data-date-picker-trigger]');
        await press(el, '[data-date="2026-06-15"]');
        await press(el, '[data-date="2026-06-18"]');
      },
    ],
    [
      'preset',
      '2026-06-01',
      '2026-06-07',
      async (el) => {
        await press(el, '[data-date-picker-trigger]');
        await press(el, '[data-date-picker-preset]');
      },
    ],
    [
      'Clear button',
      '',
      '',
      async (el) => {
        await press(el, '[data-date-picker-trigger]');
        await press(el, '[data-date-picker-clear]');
      },
    ],
  ];

  it.each(rangeActions)('range: %s', async (_route, start, end, act) => {
    const seen: Seen[] = [];
    const el = mountRange(seen);
    await enter(el, '[data-date-picker-input-start]', '2026-02-31');
    await act(el);
    expect(seen).toEqual([range(start, end)]);
  });

  it('an incomplete range, invalid text or a disabled picker commits nothing', async () => {
    const seen: Seen[] = [];
    const el = mountRange(seen);
    await enter(el, '[data-date-picker-input-start]', '');
    await enter(el, '[data-date-picker-input-start]', 'soon');
    expect(entries(el)).toEqual([
      ['window-start', '2026-06-10'],
      ['window-end', '2026-06-20'],
    ]);
    await press(el, '[data-date-picker-trigger]');
    const preset = el.querySelector<HTMLElement>('[data-date-picker-preset]');
    await setFieldsetDisabled(el, true);
    preset?.click();
    await taskEnd();
    await setFieldsetDisabled(el, false);
    expect(entries(el)).toEqual([
      ['window-start', '2026-06-10'],
      ['window-end', '2026-06-20'],
    ]);
    expect(seen).toEqual([]);
  });

  it.each(['2026-06-20', ''])(
    'a value written back at change(%j) wins in the form value and the typed field',
    async (typed) => {
      const config: PickerOptions = {
        label: 'Due',
        locale: 'en-US',
        name: 'due',
        onChange: () => {
          Object.assign(el, config);
        },
        textEntry: true,
        value: '2026-06-10',
      };
      const el: DatePickerElement = mountDate(config);
      await enter(el, '[data-date-picker-input]', typed);
      expect(state(el).value).toBe('2026-06-10');
      expect(el.querySelector<HTMLInputElement>('[data-date-picker-input]')?.value).toBe(
        '2026-06-10'
      );
    }
  );

  it('a range written back at change wins, and it is the one announced', async () => {
    const spoken: string[] = [];
    const config: PickerOptions = {
      label: 'Window',
      locale: 'en-US',
      mode: 'range',
      name: 'window',
      onChange: () => {
        Object.assign(el, config);
      },
      textEntry: true,
      value: ['2026-06-10', '2026-06-20'],
    };
    const el: DatePickerElement = mountDate(config);
    el.messages = {
      rangeSelected: (start, end) => {
        const message = `${start} / ${end}`;
        spoken.push(message);
        return message;
      },
    };
    spoken.length = 0;
    const start = el.querySelector<HTMLInputElement>('[data-date-picker-input-start]');
    if (!start) throw new Error('input not rendered');
    await typeInto(start, '2026-07-01');
    await enter(el, '[data-date-picker-input-end]', '2026-07-05');
    expect(entries(el)).toEqual([
      ['window-start', '2026-06-10'],
      ['window-end', '2026-06-20'],
    ]);
    expect(start.value).toBe('2026-06-10');
    expect(spoken).toEqual(['Wednesday, June 10, 2026 / Saturday, June 20, 2026']);
  });
});
