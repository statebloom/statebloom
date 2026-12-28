// What every form-associated tag of both packages has in common with a native form control (ADR-0041 §3,
// §4), in each engine: the standard members, a value that reads as it is submitted, a form that is right in
// the same call as a write, reset, restore, disabling and validation. After them come the events every value
// control reports a change with (§5), also those of the controls that take no part in a form.
//
// Two samples of the docs site are rows too: fields written with `defineView`, as an author would, the
// second one in a shadow root.
//
// To add a tag, add one row to `rows`. The last test fails for a registered form-associated tag without one.
// A tag without form association that has a value gets a row in `others`; the test before fails for a tag
// whose manifest declares `change` and has no row.
import './test-setup.js';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { page, userEvent } from 'vitest/browser';
import viewManifest from '../../view/custom-elements.json' with { type: 'json' };
import uiManifest from '../custom-elements.json' with { type: 'json' };
import * as overlays from '@statebloom/view/overlays';
import * as primitives from '@statebloom/view/primitives';
import * as table from '@statebloom/view/table';
import * as virtualList from '@statebloom/view/virtual-list';
import * as forms from './forms/index.js';
import * as ui from './index.js';

/** The samples of the pages about forms and the shadow root. Vite resolves the glob: an import would put
 * the examples in this package's TypeScript project. */
declare global {
  interface ImportMeta {
    glob(pattern: string, options: { readonly eager: true }): Readonly<Record<string, unknown>>;
  }
}
const SAMPLES = ['docs-star-rating', 'docs-code-field'];
import.meta.glob('../../../examples/devtools-demo/src/docs/{shadow-field,star-rating}.ts', {
  eager: true,
});

/** The members of a native control. */
interface FormControl extends HTMLElement {
  checkValidity(): boolean;
  disabled: boolean;
  readonly form: HTMLFormElement | null;
  formStateRestoreCallback(state: string | null, mode: 'autocomplete' | 'restore'): void;
  readonly labels: NodeList;
  name: string;
  reportValidity(): boolean;
  required: boolean;
  setCustomValidity(message: string): void;
  readonly type?: string;
  readonly updateComplete?: Promise<unknown>;
  readonly validationMessage: string;
  readonly validity: ValidityState;
  readonly willValidate: boolean;
}

type Entries = ReadonlyArray<readonly [name: string, value: File | string]>;

interface Row {
  /** Change the default value to {@link next} as a user does. */
  readonly act: (el: FormControl) => Promise<void>;
  /** What commits the change `act` made, where the platform has a second step. */
  readonly commit?: () => Promise<void>;
  /** Give a new element everything but its value, name and constraints. */
  readonly configure?: (el: FormControl) => void;
  /** Two values, neither of them empty: the default of the form, and another one. A control without a
   * default is given it as its value, and a reset empties it. */
  readonly default: unknown;
  /** The value that a `required` control does not accept; left out where there is always a value. */
  readonly empty?: unknown;
  /** What the form gets for a value, under the name `field`. */
  readonly entries: (value: never) => Entries;
  /** What is inside the tag. */
  readonly html?: string;
  /** `false` for a form of several fields, which a `<label>` cannot name. */
  readonly labellable?: false;
  readonly name: string;
  /** What a label outside the tag names, where that is not the control it focuses. */
  readonly named?: string;
  readonly next: unknown;
  /** `checked` for a checkbox or a switch, `files` for a file field, which has no default. */
  readonly property?: 'checked' | 'files';
  /** The value at each change that `act` makes, where that is more than {@link next} once. */
  readonly reports?: readonly unknown[];
  /** `false` for the declarative form, which is not a value control: its fields report their own. */
  readonly reportsEvents?: false;
  /** `false` when nothing is handed to the browser: a one-time code, a control the author wrote. */
  readonly restores?: false;
  readonly tag: string;
  /** `type`, where a native control has one. */
  readonly type?: string;
}

const LABEL = 'Field';
const NOTHING = (): void => {};
const single = (value: string): Entries => [['field', value]];
const token = (checked: boolean): Entries => (checked ? [['field', 'on']] : []);
const inside = (el: HTMLElement, selector: string): HTMLElement => {
  const found = (el.shadowRoot ?? el).querySelector<HTMLElement>(selector);
  if (found === null) throw new Error(`<${el.localName}> has no ${selector}`);
  return found;
};
const click = (selector: string) => (el: FormControl) => userEvent.click(inside(el, selector));
const fill = (selector: string, text: string) => (el: FormControl) =>
  userEvent.fill(inside(el, selector), text);
const press = (selector: string, keys: string) => async (el: FormControl) => {
  inside(el, selector).focus();
  await userEvent.keyboard(keys);
};
const configured =
  (options: object = {}) =>
  (el: FormControl) =>
    Object.assign(el, { label: LABEL, ...options });
const choices = [
  { label: 'A', value: 'a' },
  { label: 'B', value: 'b' },
];

const file = (name: string): File => new File([name], name, { lastModified: 1 });
const [one, two] = [file('one.txt'), file('two.txt')];
const files = {
  act: (el: FormControl) => userEvent.upload(inside(el, 'input'), two),
  default: [one],
  empty: [],
  entries: (value: readonly File[]) => value.map((entry) => ['field', entry] as const),
  next: [two],
  property: 'files',
  restores: false,
  tag: 'sb-file-input',
  type: 'file',
} satisfies Partial<Row>;

const rows: readonly Row[] = [
  { ...files, configure: configured(), name: 'sb-file-input' },
  {
    ...files,
    html: `<label>${LABEL} <input type="file"></label>`,
    name: 'sb-file-input around its field',
  },
  {
    act: click('[role="switch"]'),
    configure: (el) => el.setAttribute('label', LABEL),
    default: false,
    empty: false,
    entries: token,
    name: 'sb-switch',
    next: true,
    property: 'checked',
    tag: 'sb-switch',
    type: 'checkbox',
  },
  {
    act: click('input'),
    default: false,
    empty: false,
    entries: token,
    html: `<label>${LABEL} <input type="checkbox"></label>`,
    name: 'sb-switch around a checkbox',
    next: true,
    property: 'checked',
    restores: false,
    tag: 'sb-switch',
    type: 'checkbox',
  },
  {
    act: click('[role="checkbox"]'),
    configure: configured(),
    default: false,
    empty: false,
    entries: token,
    name: 'sb-checkbox',
    next: true,
    property: 'checked',
    tag: 'sb-checkbox',
    type: 'checkbox',
  },
  {
    act: click('input'),
    default: false,
    empty: false,
    entries: token,
    html: `<label><input type="checkbox"> ${LABEL}</label>`,
    name: 'sb-checkbox around a checkbox',
    next: true,
    property: 'checked',
    restores: false,
    tag: 'sb-checkbox',
    type: 'checkbox',
  },
  {
    act: click('div:nth-of-type(3) > [role="checkbox"]'),
    configure: configured({ items: choices }),
    default: ['a'],
    empty: [],
    entries: (values: readonly string[]) => values.map((value) => ['field', value]),
    name: 'sb-checkbox-group',
    named: 'fieldset',
    next: ['a', 'b'],
    tag: 'sb-checkbox-group',
  },
  {
    act: fill('input', 'two'),
    commit: () => userEvent.tab(),
    configure: configured(),
    default: 'one',
    empty: '',
    entries: single,
    name: 'sb-input',
    next: 'two',
    tag: 'sb-input',
    type: 'text',
  },
  {
    act: fill('textarea', 'two'),
    commit: () => userEvent.tab(),
    configure: configured(),
    default: 'one',
    empty: '',
    entries: single,
    name: 'sb-textarea',
    next: 'two',
    tag: 'sb-textarea',
    type: 'textarea',
  },
  ...(['input', 'textarea'] as const).map((native): Row => ({
    act: fill(native, 'two'),
    commit: () => userEvent.tab(),
    default: 'one',
    empty: '',
    entries: single,
    html: `<label>${LABEL} <${native}>${native === 'input' ? '' : `</${native}>`}</label>`,
    name: `sb-${native} around its field`,
    next: 'two',
    restores: false,
    tag: `sb-${native}`,
    type: native === 'input' ? 'text' : 'textarea',
  })),
  {
    act: fill('input', '654321'),
    commit: () => userEvent.tab(),
    configure: configured({}),
    default: '123456',
    empty: '',
    entries: single,
    name: 'sb-input-otp',
    next: '654321',
    restores: false,
    tag: 'sb-input-otp',
    type: 'text',
  },
  ...[
    { act: press('input', '{ArrowUp}'), name: 'sb-number-input, stepped', next: 21 },
    {
      act: fill('input', '1,234.5'),
      commit: () => userEvent.tab(),
      name: 'sb-number-input, typed',
      next: 1234.5,
    },
  ].map((change): Row => ({
    ...change,
    configure: configured({ locale: 'en' }),
    default: 20,
    empty: null,
    entries: (value: number | null) => single(String(value ?? '')),
    tag: 'sb-number-input',
    type: 'number',
  })),
  {
    act: press('[role="slider"]', '{ArrowUp}'),
    configure: configured(),
    default: 20,
    entries: (value: number) => [['field', String(value)]],
    name: 'sb-slider',
    next: 21,
    tag: 'sb-slider',
    type: 'range',
  },
  {
    act: press('input', '{ArrowUp}'),
    default: 20,
    entries: (value: number) => [['field', String(value)]],
    html: `<label>${LABEL} <input type="range"></label>`,
    name: 'sb-slider around a range input',
    next: 21,
    restores: false,
    tag: 'sb-slider',
    type: 'range',
  },
  {
    act: press('[data-thumb-index="1"]', '{ArrowUp}'),
    configure: configured({ mode: 'range' }),
    default: [20, 60],
    entries: ([lower, upper]: readonly [number, number]) => [
      ['field-lower', String(lower)],
      ['field-upper', String(upper)],
    ],
    name: 'sb-slider with a range',
    next: [20, 61],
    tag: 'sb-slider',
    type: 'range',
  },
  {
    act: async (el) => {
      await userEvent.click(inside(el, '[data-dp-trigger]'));
      await userEvent.click(inside(el, '[data-date="2026-06-20"]'));
    },
    configure: configured({ locale: 'en-US' }),
    default: '2026-06-10',
    empty: '',
    entries: single,
    name: 'sb-date-picker',
    next: '2026-06-20',
    tag: 'sb-date-picker',
    type: 'date',
  },
  {
    act: async (el) => {
      await userEvent.click(inside(el, '[data-dp-trigger]'));
      await userEvent.click(inside(el, '[data-date="2026-06-15"]'));
      await userEvent.click(inside(el, '[data-date="2026-06-20"]'));
    },
    configure: configured({ locale: 'en-US', mode: 'range' }),
    default: ['2026-06-10', '2026-06-12'],
    empty: ['', ''],
    entries: ([start, end]: readonly [string, string]) => [
      ['field-start', start],
      ['field-end', end],
    ],
    name: 'sb-date-picker with a range',
    next: ['2026-06-15', '2026-06-20'],
    tag: 'sb-date-picker',
    type: 'date',
  },
  {
    act: async (el) => {
      await userEvent.click(inside(el, '[data-combobox-input]'));
      await userEvent.click(inside(el, '[role="option"]:nth-child(2)'));
    },
    configure: configured({ options: choices }),
    default: 'a',
    empty: '',
    entries: single,
    name: 'sb-combobox',
    next: 'b',
    tag: 'sb-combobox',
  },
  ...['', ' multiple'].map((multiple): Row => ({
    act: async (el) => {
      await userEvent.click(inside(el, 'sb-select-trigger'));
      if (multiple !== '') await userEvent.click(inside(el, 'sb-select-item[value="a"]'));
      await userEvent.click(inside(el, 'sb-select-item[value="b"]'));
    },
    configure: (el) => {
      if (multiple !== '') el.setAttribute('multiple', '');
      el.setAttribute('aria-label', LABEL);
    },
    default: 'a',
    empty: '',
    entries: (value: string) => (value === '' ? [] : single(value)),
    html: `<sb-select-trigger>Choose</sb-select-trigger><sb-select-content>
      <sb-select-item value="a">A</sb-select-item><sb-select-item value="b">B</sb-select-item>
    </sb-select-content>`,
    name: `sb-select${multiple}`,
    next: 'b',
    // A multiple select drops `a` first, then takes `b`.
    ...(multiple === '' ? {} : { reports: ['', 'b'] }),
    tag: 'sb-select',
    type: multiple === '' ? 'select-one' : 'select-multiple',
  })),
  {
    act: click('sb-radio[value="b"]'),
    configure: (el) => el.setAttribute('aria-label', LABEL),
    default: 'a',
    empty: '',
    entries: (value: string) => (value === '' ? [] : single(value)),
    html: '<sb-radio value="a">A</sb-radio><sb-radio value="b">B</sb-radio>',
    name: 'sb-radio-group',
    named: ':scope',
    next: 'b',
    tag: 'sb-radio-group',
  },
  {
    act: fill('input', 'Grace'),
    configure: (el) => {
      Object.assign(el, {
        cancelLabel: 'Cancel',
        fields: [{ kind: 'input', label: 'Name', name: 'name' }],
        initialValues: { name: '' },
        commit: NOTHING,
        parse: (data: unknown) => ({ data, success: true }),
        submitLabel: 'Save',
      });
    },
    default: '{"name":"Ada"}',
    entries: single,
    labellable: false,
    name: 'sb-declarative-form',
    next: '{"name":"Grace"}',
    reportsEvents: false,
    tag: 'sb-declarative-form',
  },
  {
    act: press('[role="radio"][tabindex="0"]', '{ArrowRight}'),
    configure: configured(),
    default: 2,
    empty: 0,
    entries: (stars: number) => (stars === 0 ? [] : single(String(stars))),
    name: 'the rating of the docs, written with defineView',
    named: '[role="radiogroup"]',
    next: 3,
    tag: 'docs-star-rating',
  },
  {
    act: fill('input', 'two'),
    commit: () => userEvent.tab(),
    configure: configured(),
    default: 'one',
    empty: '',
    entries: single,
    name: 'the field of the docs in a shadow root',
    next: 'two',
    tag: 'docs-code-field',
  },
];

const registered: Array<[tag: string, type: CustomElementConstructor]> = [];
beforeAll(() => {
  const define = vi.spyOn(customElements, 'define');
  for (const [name, register] of [primitives, table, virtualList, overlays, ui, forms].flatMap(
    (entry) => Object.entries(entry as Record<string, unknown>)
  )) {
    // A function that registers an element has a default for every argument; `defineView` has none.
    if (/^define[A-Z]/.test(name) && typeof register === 'function' && register.length === 0) {
      (register as () => void)();
    }
  }
  registered.push(...define.mock.calls.map(([tag, type]) => [tag, type] as (typeof registered)[0]));
  define.mockRestore();
});

/** The `ElementInternals` of each element, and the state it last handed to the browser. */
const internals = new WeakMap<HTMLElement, ElementInternals>();
const states = new WeakMap<ElementInternals, unknown>();
beforeEach(() => {
  const { attachInternals } = HTMLElement.prototype;
  vi.spyOn(HTMLElement.prototype, 'attachInternals').mockImplementation(function (
    this: HTMLElement
  ) {
    const own = attachInternals.call(this);
    internals.set(this, own);
    return own;
  });
  const { setFormValue } = ElementInternals.prototype;
  vi.spyOn(ElementInternals.prototype, 'setFormValue').mockImplementation(function (
    this: ElementInternals,
    ...args
  ) {
    states.set(this, args[1]);
    setFormValue.apply(this, args);
  });
});

afterEach(() => {
  vi.restoreAllMocks();
  document.body.replaceChildren();
});

// Without this two `File`s are equal whatever they hold. The browser makes a new one for a chosen file.
const isFile = (value: unknown): value is File =>
  Object.prototype.toString.call(value) === '[object File]';
expect.addEqualityTesters([
  (a, b) => (isFile(a) && isFile(b) ? a.name === b.name && a.size === b.size : undefined),
]);

describe.each(rows)('$name', (row) => {
  const current = row.property ?? 'value';
  const hasDefault = row.property !== 'files';
  const initial = { checked: 'defaultChecked', files: 'files', value: 'defaultValue' }[current];
  /** What a reset shows. */
  const initially = hasDefault ? row.default : row.empty;
  const read = (el: FormControl, member: string = current): unknown => Reflect.get(el, member);
  const write = (el: FormControl, value: unknown, member: string = current): void =>
    void Reflect.set(el, member, value);
  const expected = (value: unknown): Entries => row.entries(value as never);
  const entries = (form: HTMLFormElement): unknown[] =>
    [...new FormData(form)].filter(
      // The raw fields inside a declarative form have names of their own.
      ([name, value]) =>
        name.startsWith('field') &&
        // What a native file input submits while it is empty.
        !(typeof value !== 'string' && value.name === '')
    );

  function create(owner = document): FormControl {
    const el = owner.createElement(row.tag) as FormControl;
    el.innerHTML = row.html ?? '';
    return el;
  }
  function mount(prepare: (el: FormControl) => void = NOTHING) {
    const form = document.createElement('form');
    form.addEventListener('submit', (event) => event.preventDefault());
    const fieldset = document.createElement('fieldset');
    const el = create();
    fieldset.append(el);
    form.append(fieldset);
    document.body.append(form);
    row.configure?.(el);
    el.name = 'field';
    prepare(el);
    return { el, fieldset, form };
  }
  const withDefault = (el: FormControl): void => write(el, row.default, initial);
  /** What the user does, once the options are on the page. */
  const act = async (el: FormControl): Promise<void> => {
    await el.updateComplete;
    await row.act(el);
  };

  it('reports a change of the user once, when the value is already the new one', async () => {
    if (row.reportsEvents === false) return;
    const { el, form } = mount(withDefault);
    await el.updateComplete;
    // An authored control reports for itself: the element adds nothing to it.
    const source = row.html?.startsWith('<label') ? inside(el, 'input, textarea') : el;
    const heard: unknown[] = [];
    for (const type of ['input', 'change']) {
      form.addEventListener(type, (event) => {
        heard.push({
          entries: entries(form),
          from: event.target === source,
          inputEvent: event.constructor.name === 'InputEvent',
          type,
          valid: el.validity.valid,
          value: read(el),
        });
      });
    }
    await act(el);
    await row.commit?.();
    expect(heard).toEqual(
      (row.reports ?? [row.next]).flatMap((value) =>
        ['input', 'change'].map((type) => ({
          entries: expected(value),
          from: true,
          // A native checkbox, file or range input fires a plain `Event` for `input`.
          inputEvent:
            type === 'input' &&
            (source === el || !['checkbox', 'file', 'range'].includes(row.type ?? '')),
          type,
          valid: true,
          value,
        }))
      )
    );
  });

  it('reports nothing for a write from code, a reset or a restore', async () => {
    const { el, form } = mount(withDefault);
    await el.updateComplete;
    const heard: string[] = [];
    for (const type of ['input', 'change']) {
      form.addEventListener(type, () => heard.push(type));
    }
    write(el, row.next);
    write(el, row.next, initial);
    withDefault(el);
    form.reset();
    write(el, row.next);
    const state = states.get(internals.get(el)!);
    withDefault(el);
    if (typeof state === 'string') el.formStateRestoreCallback(state, 'restore');
    await el.updateComplete;
    expect(heard).toEqual([]);
  });

  it('has the members of a native control', () => {
    const { el, form } = mount(withDefault);
    expect(el.form).toBe(form);
    expect(el.name).toBe('field');
    expect(el.type).toBe(row.type);
    expect(el.required).toBe(false);
    expect(el.disabled).toBe(false);
    expect(el.willValidate).toBe(true);
    expect(el.validity.valid).toBe(true);
    expect(el.validationMessage).toBe('');
    expect(el.checkValidity()).toBe(true);
    expect(el.reportValidity()).toBe(true);

    el.name = 'field-two';
    expect(entries(form)).toEqual(
      expected(read(el)).map(([name, value]) => [name.replace('field', 'field-two'), value])
    );
    form.remove();
    expect(create().form).toBeNull();
  });

  it('lists the labels of the element', () => {
    const { el, form } = mount();
    if (row.html?.startsWith('<label')) {
      expect([...el.labels]).toEqual([el.querySelector('label')]);
      return;
    }
    const label = document.createElement('label');
    label.htmlFor = el.id = 'labelled';
    form.prepend(label);
    expect([...el.labels]).toEqual([label]);
  });

  it('is named and focused by a label outside it', async () => {
    // An authored control is inside the author's own label.
    if (row.labellable === false || row.html?.startsWith('<label')) return;
    const label = document.createElement('label');
    label.textContent = 'Outside';
    const { el } = mount((control) => {
      withDefault(control);
      // The names the row gives the element itself.
      control.removeAttribute('label');
      control.removeAttribute('aria-label');
      if ('label' in control) Reflect.set(control, 'label', undefined);
      label.htmlFor = control.id = 'labelled';
      control.closest('form')!.prepend(label);
    });
    await el.updateComplete;
    await userEvent.click(label);
    expect(el.contains(document.activeElement)).toBe(true);
    const focused = (el.shadowRoot ?? document).activeElement!;
    const named = row.named === undefined ? focused : (el.querySelector(row.named) ?? el);
    await expect.element(page.elementLocator(named)).toHaveAccessibleName(/Outside/);
    // The label's click reaches the control; it chooses nothing.
    if (row.property === undefined) expect(read(el)).toEqual(row.default);
  });

  it('submits the value it reads, in the same call as a write, without an event', () => {
    const { el, form } = mount(withDefault);
    const heard = vi.fn();
    for (const type of ['input', 'change']) form.addEventListener(type, heard);
    expect(read(el)).toEqual(row.default);
    expect(entries(form)).toEqual(expected(row.default));

    write(el, row.next);
    expect(entries(form)).toEqual(expected(row.next));
    expect(read(el)).toEqual(row.next);
    if (hasDefault) expect(read(el, initial)).toEqual(row.default);
    expect(heard).not.toHaveBeenCalled();
  });

  it('submits the value it reads after the user changed it', async () => {
    const { el, form } = mount(withDefault);
    await act(el);
    expect(read(el)).toEqual(row.next);
    expect(entries(form)).toEqual(expected(row.next));
    if (hasDefault) expect(read(el, initial)).toEqual(row.default);
  });

  it('shows the default until something changes it, and again after a reset', async () => {
    const { el, form } = mount(withDefault);
    write(el, row.next, initial);
    expect(read(el)).toEqual(row.next);
    withDefault(el);
    expect(read(el)).toEqual(row.default);

    await act(el);
    form.reset();
    expect(read(el)).toEqual(initially);
    expect(entries(form)).toEqual(expected(initially));
    withDefault(el);
    write(el, row.next, initial);
    expect(read(el)).toEqual(row.next);
  });

  it('submits nothing and is not validated while it is disabled', () => {
    const { el, fieldset, form } = mount((control) => {
      withDefault(control);
      control.setCustomValidity('Refused.');
    });
    const inForm = (takesPart: boolean): void => {
      expect(entries(form)).toEqual(takesPart ? expected(row.default) : []);
      expect(el.willValidate).toBe(takesPart);
      expect(form.checkValidity()).toBe(!takesPart);
      expect(read(el)).toEqual(row.default);
    };
    inForm(true);
    el.disabled = true;
    expect(el.disabled).toBe(true);
    inForm(false);
    el.disabled = false;
    expect(el.disabled).toBe(false);
    inForm(true);
    fieldset.disabled = true;
    expect(el.disabled).toBe(false);
    inForm(false);
    fieldset.disabled = false;
    inForm(true);
  });

  it('is invalid while a required value is missing', () => {
    const { el, form } = mount((control) => {
      if ('empty' in row) write(control, row.empty);
      else withDefault(control);
    });
    expect(form.checkValidity()).toBe(true);
    el.required = true;
    expect(el.required).toBe(true);
    const missing = 'empty' in row;
    expect(el.validity.valueMissing).toBe(missing);
    expect(el.validity.valid).toBe(!missing);
    expect(el.validationMessage === '').toBe(!missing);
    expect(el.checkValidity()).toBe(!missing);
    expect(form.checkValidity()).toBe(!missing);

    write(el, row.next);
    expect(form.checkValidity()).toBe(true);
    expect(el.validity.valid).toBe(true);
    if (!missing) return;
    write(el, row.empty);
    expect(form.checkValidity()).toBe(false);
    el.required = false;
    expect(form.checkValidity()).toBe(true);
  });

  it('focuses the control inside when it reports a missing value', async () => {
    if (!('empty' in row)) return;
    const { el, form } = mount((control) => {
      write(control, row.empty);
      control.required = true;
    });
    await el.updateComplete;
    expect(form.reportValidity()).toBe(false);
    await vi.waitFor(() => {
      expect(el.contains(document.activeElement)).toBe(true);
      if (el.shadowRoot) expect(el.shadowRoot.activeElement).toBe(inside(el, 'input'));
    });
    // Firefox spends the next click on closing its message.
    await userEvent.click(document.body);
  });

  it('takes a custom error until it is lifted', () => {
    const { el, form } = mount(withDefault);
    el.setCustomValidity('Taken.');
    const refused = (): void => {
      expect(el.validity.customError).toBe(true);
      expect(el.validationMessage).toBe('Taken.');
      expect(form.checkValidity()).toBe(false);
    };
    refused();
    write(el, row.next);
    refused();
    el.setCustomValidity('');
    expect(el.validity.valid).toBe(true);
    expect(form.checkValidity()).toBe(true);
  });

  it('shows the state it handed to the browser again', () => {
    const state = (el: FormControl): unknown => states.get(internals.get(el)!);
    const { el } = mount(withDefault);
    write(el, row.next);
    if (row.restores === false) {
      expect(state(el) ?? null).toBeNull();
      return;
    }
    const saved = [row.default, row.next, ...('empty' in row ? [row.empty] : [])].map((value) => {
      write(el, value);
      expect(typeof state(el)).toBe('string');
      return [value, state(el) as string] as const;
    });
    for (const [value, text] of saved) {
      const again = mount(withDefault);
      again.el.formStateRestoreCallback(text, 'restore');
      expect(read(again.el)).toEqual(value);
      expect(entries(again.form)).toEqual(expected(value));
      again.form.reset();
      expect(read(again.el)).toEqual(row.default);
      if (row.html !== undefined) continue; // its choices are inside the tag from the start
      // The browser may restore before the page has configured the element.
      const early = create();
      early.setAttribute('name', 'field');
      again.form.replaceChildren(early);
      early.formStateRestoreCallback(text, 'restore');
      row.configure?.(early);
      expect(read(early)).toEqual(value);
    }
  });

  it('ignores the state of another element', () => {
    const { el } = mount((control) => {
      withDefault(control);
      write(control, row.next);
      control.name = 'field-two';
    });
    const state = states.get(internals.get(el)!);
    if (typeof state !== 'string') return;
    const other = mount(withDefault);
    other.el.formStateRestoreCallback(state, 'restore');
    expect(read(other.el)).toEqual(row.default);
  });

  it('keeps what a host wrote before the tag was defined', () => {
    // A document without a registry: the element upgrades when it enters this one.
    const el = create(document.implementation.createHTMLDocument());
    withDefault(el);
    Object.assign(el, { name: 'field', required: true });
    write(el, row.next);
    row.configure?.(el);
    const form = document.createElement('form');
    form.append(el);
    document.body.append(form);
    expect(read(el)).toEqual(row.next);
    if (hasDefault) expect(read(el, initial)).toEqual(row.default);
    expect(el.required).toBe(true);
    expect(entries(form)).toEqual(expected(row.next));
  });
});

/** A value control that takes no part in a form. */
interface Other {
  readonly act: (el: FormControl) => Promise<void>;
  readonly configure?: (el: FormControl) => void;
  readonly html: string;
  readonly member: 'pressed' | 'value';
  readonly next: unknown;
  readonly tag: string;
}

const others: readonly Other[] = [
  {
    act: click('[data-tab-value="b"]'),
    configure: (el) => {
      Object.assign(el, {
        label: LABEL,
        value: 'a',
        tabs: [
          { content: 'A', value: 'a' },
          { content: 'B', value: 'b' },
        ],
      });
    },
    html: '',
    member: 'value',
    next: 'b',
    tag: 'sb-tabs',
  },
  {
    act: (el) => userEvent.click(el),
    html: 'Bold',
    member: 'pressed',
    next: true,
    tag: 'sb-toggle',
  },
  {
    act: click('sb-toggle[value="b"]'),
    html: '<sb-toggle value="a">A</sb-toggle><sb-toggle value="b">B</sb-toggle>',
    member: 'value',
    next: 'b',
    tag: 'sb-toggle-group',
  },
  {
    act: click('sb-accordion-trigger'),
    html: `<sb-accordion-item value="a"><sb-accordion-trigger>A</sb-accordion-trigger>
      <sb-accordion-panel>Text</sb-accordion-panel></sb-accordion-item>`,
    member: 'value',
    next: 'a',
    tag: 'sb-accordion',
  },
  {
    act: click('[data-resizable-step="increase"]'),
    configure: (el) => {
      el.setAttribute('aria-label', LABEL);
      el.setAttribute('step', '5');
    },
    html: '<div data-resizable-pane>One</div><div data-resizable-handle></div><div data-resizable-pane>Two</div>',
    member: 'value',
    next: 55,
    tag: 'sb-resizable',
  },
];

describe.each(others)('$tag', (row) => {
  async function mount() {
    const form = document.createElement('form');
    const el = document.createElement(row.tag) as FormControl;
    el.innerHTML = row.html;
    form.append(el);
    document.body.append(form);
    row.configure?.(el);
    const heard: unknown[] = [];
    for (const type of ['input', 'change']) {
      form.addEventListener(type, (event) => {
        heard.push({
          from: event.target === el,
          inputEvent: event.constructor.name === 'InputEvent',
          type,
          value: Reflect.get(el, row.member),
        });
      });
    }
    return { el, heard };
  }

  it('reports a change of the user once, when the value is already the new one', async () => {
    const { el, heard } = await mount();
    await row.act(el);
    expect(heard).toEqual(
      ['input', 'change'].map((type) => ({
        from: true,
        inputEvent: type === 'input',
        type,
        value: row.next,
      }))
    );
  });

  it('reports nothing for a write from code', async () => {
    const { el, heard } = await mount();
    Reflect.set(el, row.member, row.next);
    expect(Reflect.get(el, row.member)).toEqual(row.next);
    expect(heard).toEqual([]);
  });
});

it('has a row for every tag that declares `change`', () => {
  const declared = [uiManifest, viewManifest].flatMap(({ modules }) =>
    modules.flatMap(({ declarations }) =>
      (declarations as ReadonlyArray<{ events?: Array<{ name: string }>; tagName?: string }>)
        .filter((entry) => entry.events?.some((event) => event.name === 'change'))
        .map((entry) => entry.tagName!)
    )
  );
  const covered = [...rows, ...others].map((row) => row.tag);
  expect(declared.filter((tag) => !covered.includes(tag))).toEqual([]);
  expect(declared.length).toBeGreaterThan(0);
});

it('covers every form-associated tag of both packages', () => {
  const tags = registered
    .filter(([, type]) => 'formAssociated' in type && type.formAssociated === true)
    .map(([tag]) => tag);
  expect(new Set(rows.map(({ tag }) => tag))).toEqual(new Set([...tags, ...SAMPLES]));
  expect(tags.length).toBeGreaterThan(0);
});
