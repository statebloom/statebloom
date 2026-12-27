// `<sb-input>` and `<sb-textarea>` as HTML: both forms of ADR-0041 §4, in a page with no framework.
import './test-setup.js';
import axe from 'axe-core';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { page, userEvent } from 'vitest/browser';
import { renderInto, taskEnd } from './declared.test.support.js';
import { loadStyles } from './elements.test.support.js';
import { defineInput, input, type InputElement } from './input.js';
import { defineTextarea, textarea, type TextareaElement } from './textarea.js';

let warnings: string[];
let teardown: AbortController;

beforeAll(async () => {
  await loadStyles();
  defineInput();
  defineTextarea();
});
beforeEach(() => {
  teardown = new AbortController();
  warnings = [];
  vi.spyOn(console, 'warn').mockImplementation((message: string) => void warnings.push(message));
});
afterEach(() => {
  teardown.abort();
  document.body.replaceChildren();
  vi.restoreAllMocks();
});

type Field = InputElement | TextareaElement;
type Native = HTMLInputElement | HTMLTextAreaElement;

const kinds = [
  { factory: input, native: 'input', open: '<input', close: '>', tag: 'sb-input' },
  {
    factory: textarea,
    native: 'textarea',
    open: '<textarea',
    close: '></textarea>',
    tag: 'sb-textarea',
  },
] as const;

function mount(kind: (typeof kinds)[number], markup: string) {
  document.body.innerHTML = markup;
  const el = document.querySelector<Field>(kind.tag)!;
  const heard: string[] = [];
  for (const type of ['input', 'change']) {
    document.body.addEventListener(
      type,
      (event) => void heard.push(`${event.type} ${(event.target as Native).value}`),
      { signal: teardown.signal }
    );
  }
  return { control: el.querySelector<Native>(kind.native)!, el, heard };
}
const entries = (): Array<[string, FormDataEntryValue]> => [
  ...new FormData(document.querySelector('form')!),
];
const accessible = async (el: Element): Promise<void> => {
  const { violations } = await axe.run(el, { rules: { region: { enabled: false } } });
  expect(violations).toEqual([]);
};

describe.each(kinds)('<$tag>, attribute form', (kind) => {
  const { tag } = kind;

  it('renders a named and described field from HTML alone, and submits what is typed', async () => {
    const { control, el, heard } = mount(
      kind,
      `<i id="d">Shown to others.</i><form><${tag} name="x" label="Name" value="Ada" hint="As on your card."
        error-message="Too short." invalid required describedby="d" maxlength="20"></${tag}></form>`
    );
    expect(page.getByRole('textbox', { exact: true, name: 'Name' }).elements()).toEqual([control]);
    expect(control).toHaveAccessibleDescription('Shown to others. As on your card. Too short.');
    expect(control).toBeRequired();
    expect(control).toBeInvalid();
    expect(control.maxLength).toBe(20);
    expect(el.querySelector('[role="alert"]')!.textContent!.trim()).toBe('Too short.');
    expect(entries()).toEqual([['x', 'Ada']]);
    await accessible(el);
    await userEvent.click(el.querySelector('label')!);
    expect(document.activeElement).toBe(control);
    await userEvent.fill(control, 'Grace');
    await userEvent.tab();
    expect(entries()).toEqual([['x', 'Grace']]);
    expect(heard).toEqual(['input Grace', 'change Grace']);
    document.querySelector('form')!.reset();
    expect(control.value).toBe('Ada');
    await taskEnd();
    expect(warnings).toEqual([]);
  });

  it('takes its name from outside: `labelledby`, or a label whose click reaches it', async () => {
    mount(kind, `<b id="n">City</b><${tag} labelledby="n"></${tag}>`);
    expect(page.getByRole('textbox', { exact: true, name: 'City' }).elements()).toHaveLength(1);
    const { control } = mount(kind, `<label for="f">Street</label><${tag} id="f"></${tag}>`);
    expect(page.getByRole('textbox', { exact: true, name: 'Street' }).elements()).toEqual([
      control,
    ]);
    await userEvent.click(document.querySelector('label')!);
    expect(document.activeElement).toBe(control);
  });

  it('brings the constraints and the text up to date in the call that writes them', () => {
    const { control, el } = mount(kind, `<form><${tag} name="x" label="Name"></${tag}></form>`);
    const form = document.querySelector('form')!;
    el.required = true;
    expect(form.checkValidity()).toBe(false);
    el.value = 'Ada';
    expect([control.value, form.checkValidity()]).toEqual(['Ada', true]);
    el.disabled = true;
    expect([control.disabled, entries()]).toEqual([true, []]);
  });

  it('is the same element from attributes, properties and its factory', () => {
    const { el } = mount(
      kind,
      `<${tag} label="A" name="n" value="v" size="lg" placeholder="p" autocomplete="name" hide-label
        root-class="mine" test-id="t"></${tag}>`
    );
    const options = {
      autocomplete: 'name',
      defaultValue: 'v',
      hideLabel: true,
      label: 'A',
      name: 'n',
      placeholder: 'p',
      size: 'lg',
      testId: 't',
    } as const;
    const fromProperties = Object.assign(document.createElement(tag), options, {
      rootClass: 'mine',
    });
    document.body.append(fromProperties);
    const fromFactory = renderInto(kind.factory({ ...options, class: 'mine' })).querySelector(tag)!;
    const markup = (element: Element): string =>
      element.innerHTML.replaceAll(/sb-\w+-\d+/g, 'id').replaceAll(/<!--.*?-->/g, '');
    expect(markup(el)).toContain('mine');
    expect(markup(fromProperties)).toBe(markup(el));
    expect(markup(fromFactory)).toBe(markup(el));
  });
});

describe.each(kinds)('<$tag>, authored form', (kind) => {
  const { close, open, tag } = kind;

  it('styles the field, adds the hint and the error, and leaves the form to it', async () => {
    const { control, el, heard } = mount(
      kind,
      `<form><${tag} hint="As on your card." error-message="Too short." invalid size="lg">
        <label>Name ${open} name="x" aria-describedby="own"${close}</label></${tag}></form>`
    );
    expect(page.getByRole('textbox', { exact: true, name: 'Name' }).elements()).toEqual([control]);
    expect(control).toHaveAccessibleDescription('As on your card. Too short.');
    expect(control.getAttribute('aria-describedby')!.startsWith('own ')).toBe(true);
    expect(control).toBeInvalid();
    expect(el).toHaveAttribute('data-invalid');
    const { borderTopWidth, fontSize, fontWeight, paddingLeft } = getComputedStyle(control);
    expect([borderTopWidth, fontSize, fontWeight, paddingLeft]).toEqual([
      '2px',
      '16px',
      '400',
      '16px',
    ]);
    // The browser reports the author's own ids that name nothing; the check is about ours.
    control.removeAttribute('aria-describedby');
    await taskEnd();
    expect(control).toHaveAccessibleDescription('As on your card. Too short.');
    await accessible(el);
    await userEvent.fill(control, 'Grace');
    await userEvent.tab();
    expect(heard).toEqual(['input Grace', 'change Grace']);
    expect(el.value).toBe('Grace');
    expect(entries()).toEqual([['x', 'Grace']]);
    Object.assign(el, { hint: undefined, invalid: false });
    await el.updateComplete;
    expect(control).not.toHaveAttribute('aria-describedby');
    expect(control).not.toHaveAttribute('aria-invalid');
    expect(el).not.toHaveAttribute('data-invalid');
  });

  it('reads and writes the options of the field on it, and clears one that has no default', () => {
    const { control, el } = mount(
      kind,
      `<${tag}><label>Name ${open} maxlength="5" placeholder="p"${close}</label></${tag}>`
    );
    expect([el.maxLength, el.placeholder]).toEqual([5, 'p']);
    el.maxLength = undefined;
    expect(control).not.toHaveAttribute('maxlength');
    expect(el.maxLength).toBeUndefined();
    el.required = true;
    expect(control.required).toBe(true);
    expect(el.validity.valueMissing).toBe(true);
  });
});

it('<sb-input> takes any text-like field, and no control beside it', () => {
  document.body.innerHTML = `<sb-input><input type="hidden" name="a" value="1"><label>Day
    <input type="date" name="b" value="2026-06-10"></label></sb-input>`;
  const el = document.querySelector('sb-input')!;
  expect([el.name, el.value]).toEqual(['b', '2026-06-10']);
  expect(el.querySelector('[type="hidden"]')).not.toHaveAttribute('class');
});
