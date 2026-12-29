// `<sb-button>` driven with real input, in both forms: a native button the author wrote and one the
// element renders. The native button does the submitting, resetting, disabling and focusing, and its
// events reach a listener on the tag.
import './test-setup.js';
import axe from 'axe-core';
import { html } from '@statebloom/view';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { page, userEvent } from 'vitest/browser';
import { button, buttonClass, ButtonElement, defineButton } from './button.js';
import { renderInto, taskEnd } from './declared.test.support.js';
import { loadStyles } from './elements.test.support.js';
import { tab } from './tab.test.support.js';

let warnings: string[];

beforeAll(async () => {
  await loadStyles();
  defineButton();
});
beforeEach(() => {
  warnings = [];
  vi.spyOn(console, 'warn').mockImplementation((message: string) => void warnings.push(message));
});
afterEach(() => {
  vi.restoreAllMocks();
  document.body.replaceChildren();
});

const inner = (element: Element): HTMLButtonElement => element.querySelector('button')!;
function mount(markup: string): ButtonElement {
  document.body.innerHTML = markup;
  return document.querySelector('sb-button')!;
}

/** One button in each form, with the same options. */
const FORMS = [
  [
    'authored',
    (tag: string, control: string, text: string) =>
      `<sb-button ${tag}><button ${control}>${text}</button></sb-button>`,
  ],
  [
    'attribute',
    (tag: string, control: string, text: string) =>
      `<sb-button ${tag} ${control} label="${text}"></sb-button>`,
  ],
] as const;

describe.each(FORMS)('<sb-button>, %s form', (form, write) => {
  /** A form around the button, with a text field and what the form was asked to do. */
  function inForm(tag: string, control: string, text: string) {
    const element = mount(
      `<form><input name="title" value="Draft">${write(tag, control, text)}</form>`
    );
    const owner = document.querySelector('form')!;
    const submits: Array<Record<string, FormDataEntryValue>> = [];
    owner.addEventListener('submit', (event) => {
      event.preventDefault();
      submits.push(Object.fromEntries(new FormData(owner, event.submitter)));
    });
    return { element, field: document.querySelector('input')!, submits };
  }

  it('is a named button with the look of button(), from HTML alone', async () => {
    const element = mount(write('tone="info"', 'type="button"', 'Save'));
    expect(page.getByRole('button', { exact: true, name: 'Save' }).elements()).toEqual([
      inner(element),
    ]);
    expect(inner(element).className).toBe(buttonClass({ tone: 'info' }));
    expect(getComputedStyle(element).display).toBe('contents');
    const { violations } = await axe.run(element, { rules: { region: { enabled: false } } });
    expect(violations).toEqual([]);
    await taskEnd();
    expect(warnings).toEqual([]);
  });

  it('delivers one click to a listener on the tag', async () => {
    const heard = vi.fn();
    const element = mount(write('', 'type="button"', 'Save'));
    element.addEventListener('click', heard);
    await userEvent.click(inner(element));
    element.click();
    expect(heard).toHaveBeenCalledTimes(2);
  });

  it('submits the form with its own name and value, by click and by Enter in a field', async () => {
    const { element, field, submits } = inForm(
      '',
      'type="submit" name="intent" value="publish"',
      'Publish'
    );
    await userEvent.click(inner(element));
    field.focus();
    await userEvent.keyboard('{Enter}');
    expect(submits).toEqual([
      { intent: 'publish', title: 'Draft' },
      { intent: 'publish', title: 'Draft' },
    ]);
  });

  it('resets the form', async () => {
    const { element, field } = inForm('', 'type="reset"', 'Clear');
    await userEvent.fill(field, 'Edited');
    await userEvent.click(inner(element));
    expect(field.value).toBe('Draft');
  });

  it('is out of reach while disabled', async () => {
    const heard = vi.fn();
    const element = mount(write('', 'type="button" disabled', 'Save'));
    element.addEventListener('click', heard);
    element.click();
    element.focus();
    await tab();
    expect(heard).not.toHaveBeenCalled();
    expect(document.activeElement).not.toBe(inner(element));
  });

  it('keeps focus while loading, shows it, and lets no click or submit through', async () => {
    const { element, submits } = inForm('', 'type="submit"', 'Save');
    const heard = vi.fn();
    element.addEventListener('click', heard);
    element.focus();
    const control = inner(element);
    const { width } = control.getBoundingClientRect();
    expect(document.activeElement).toBe(control);
    element.loading = true;
    await element.updateComplete;
    expect(document.activeElement).toBe(control);
    expect(control).toHaveAttribute('aria-busy', 'true');
    expect(control).toHaveAttribute('aria-disabled', 'true');
    expect(control.getBoundingClientRect().width).toBeCloseTo(width);
    const spinner =
      form === 'authored'
        ? getComputedStyle(control, '::after')
        : getComputedStyle(control.querySelector(String.raw`.sb\:animate-spin`)!);
    expect([spinner.animationName, spinner.width]).toEqual(['sb-spin', '16px']);
    await userEvent.keyboard('{Enter}');
    await userEvent.keyboard(' ');
    element.click();
    expect(heard).not.toHaveBeenCalled();
    expect(submits).toEqual([]);
    element.loading = false;
    await element.updateComplete;
    expect(control).not.toHaveAttribute('aria-busy');
    expect(document.activeElement).toBe(control);
    await userEvent.keyboard('{Enter}');
    expect(heard).toHaveBeenCalledTimes(1);
    expect(submits).toHaveLength(1);
  });
});

describe('<sb-button>, authored form', () => {
  it('styles a link, and leaves it a link', () => {
    mount('<sb-button variant="outline"><a href="#x" class="mine">Docs</a></sb-button>');
    const link = document.querySelector('a')!;
    expect(link.classList.contains('mine')).toBe(true);
    expect(getComputedStyle(link).textDecorationLine).toBe('none');
    expect(getComputedStyle(link).borderTopWidth).toBe('1px');
    expect(page.getByRole('link', { name: 'Docs' }).elements()).toEqual([link]);
  });

  it('hides the text and the icon of a loading button and keeps them in place', () => {
    const element = mount('<sb-button loading><button><i>*</i>Save</button></sb-button>');
    const control = inner(element);
    expect(getComputedStyle(control).webkitTextFillColor).toBe('rgba(0, 0, 0, 0)');
    expect(getComputedStyle(control.querySelector('i')!).opacity).toBe('0');
    expect(control.textContent).toBe('*Save');
  });

  it('reports loose text with both correct forms and leaves it there', async () => {
    const element = mount('<sb-button>Save</sb-button>');
    await taskEnd();
    expect(element.textContent).toBe('Save');
    expect(warnings).toHaveLength(1);
    expect(warnings[0]).toContain('[SB310]');
    expect(warnings[0]).toContain('<sb-button><button type="button">Save</button></sb-button>');
    expect(warnings[0]).toContain('<sb-button label="Save"></sb-button>');
  });

  it('reports an option that belongs on the button', async () => {
    mount('<sb-button type="submit" disabled><button>Save</button></sb-button>');
    await taskEnd();
    expect(warnings).toHaveLength(1);
    expect(warnings[0]).toContain('[SB311] <sb-button> has "type", "disabled" set on the tag');
  });
});

describe('<sb-button>, attribute form', () => {
  const OPTIONS = {
    disabled: true,
    label: 'Save',
    name: 'intent',
    rootClass: 'mine',
    size: 'lg',
    testId: 'save',
    tone: 'warning',
    type: 'submit',
    value: 'v',
    variant: 'outline',
  } as const;

  it('gives the same button from attributes, from properties and from button()', () => {
    const fromAttributes = mount(
      '<sb-button disabled label="Save" name="intent" root-class="mine" size="lg" test-id="save" ' +
        'tone="warning" type="submit" value="v" variant="outline"></sb-button>'
    );
    const fromProperties = Object.assign(document.createElement('sb-button'), OPTIONS);
    document.body.append(fromProperties);
    const { rootClass, ...shared } = OPTIONS;
    const host = renderInto(button({ ...shared, class: rootClass }));
    const [first, second, third] = [fromAttributes, fromProperties, host].map(
      (parent) => inner(parent).cloneNode(true) as Element
    );
    expect(second!.isEqualNode(first!)).toBe(true);
    expect(third!.isEqualNode(first!)).toBe(true);
  });

  it('renders nothing without a label and says so once', async () => {
    const element = mount('<sb-button tone="info"></sb-button>');
    expect(inner(element)).toBeNull();
    await taskEnd();
    element.tone = 'neutral';
    await taskEnd();
    expect(warnings).toHaveLength(1);
    expect(warnings[0]).toContain('[SB309] <sb-button> renders nothing: "label" is required');
    element.label = 'Save';
    await element.updateComplete;
    expect(inner(element).textContent!.trim()).toBe('Save');
  });

  it('submits a form it is outside of, through `form`, and takes `autofocus`', async () => {
    const submits = vi.fn((event: Event) => event.preventDefault());
    const element = mount(
      '<form id="f"></form><sb-button form="f" type="submit" label="Go" autofocus></sb-button>'
    );
    document.querySelector('form')!.addEventListener('submit', submits);
    expect(inner(element).autofocus).toBe(true);
    await userEvent.click(inner(element));
    expect(submits).toHaveBeenCalledTimes(1);
  });
});

it('button() takes its text from `label`, and its name from it when it has children', () => {
  const plain = renderInto(button({ label: 'Save' }));
  expect(inner(plain).textContent!.trim()).toBe('Save');
  expect(inner(plain)).not.toHaveAttribute('aria-label');
  const icon = renderInto(button({ label: 'Close' }, html`<i>x</i>`));
  expect(inner(icon)).toHaveAttribute('aria-label', 'Close');
});
