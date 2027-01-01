// With the checked-in stylesheet, which has no reset, every styled native control that shows text
// takes its parent's font family. `../native-control-font.node.test.ts` lists the controls.
import './test-setup.js';
// The merge entry: `font-[family-name:inherit]` must not be merged away, nor take a weight with it.
import './merge.js';
import { fieldArray } from '@statebloom/view/forms';
import { defineCombobox, defineCommand, defineDialog } from '@statebloom/view/overlays';
import { html, render } from '@statebloom/view';
import { defineReorderList } from '@statebloom/view/reorder-list';
import { afterEach, beforeAll, describe, expect, it } from 'vitest';
import { button, buttonClass } from './button.js';
import { defineDatePicker } from './date-picker.js';
import { taskEnd } from './declared.test.support.js';
import { defineDeclarativeForm } from './forms/declarative-form.js';
import { defineFileInput } from './file-input.js';
import { defineNumberInput } from './number-input.js';
import { defineOtpInput } from './otp-input.js';
import { defineInput } from './input.js';
import { menubarTriggerClass, menuItemClass, menuTriggerClass } from './menu.js';
import { pagination } from './pagination.js';
import { popoverTriggerClass } from './popover.js';
import { resizableStepClass } from './resizable.js';
import { defineTextarea } from './textarea.js';

const FONT = 'Georgia, serif';

beforeAll(async () => {
  const sheet = document.createElement('link');
  sheet.rel = 'stylesheet';
  sheet.href = new URL('../styles.css', import.meta.url).href;
  const { promise, resolve, reject } = Promise.withResolvers<void>();
  sheet.addEventListener('load', () => resolve());
  sheet.addEventListener('error', reject);
  document.head.append(sheet);
  await promise;
  defineFileInput();
  defineNumberInput();
  defineInput();
  defineTextarea();
  defineOtpInput();
  defineDatePicker();
  defineDeclarativeForm();
  defineCombobox();
  defineCommand();
  defineDialog();
  defineReorderList();
});
afterEach(() => document.body.replaceChildren());

function mount(content: unknown): HTMLElement {
  const host = document.createElement('div');
  host.style.fontFamily = FONT;
  document.body.append(host);
  render(content, host);
  return host;
}

function configured(host: HTMLElement, tag: string, options: object): HTMLElement {
  const element = document.createElement(tag);
  Object.assign(element, options);
  host.append(element);
  return element;
}

/** Each selector matches, and every match has its parent's family, which is the host's. */
function expectParentFont(host: HTMLElement, ...selectors: string[]): void {
  const family = getComputedStyle(host).fontFamily;
  expect(family).toContain('Georgia');
  for (const selector of selectors) {
    const controls = [...host.querySelectorAll(selector)];
    expect(controls.length, selector).toBeGreaterThan(0);
    for (const control of controls) {
      expect(getComputedStyle(control.parentElement!).fontFamily, selector).toBe(family);
      expect(getComputedStyle(control).fontFamily, selector).toBe(family);
    }
  }
}

describe('native controls take the parent font', () => {
  it('button(), pagination() and the field array buttons', () => {
    const host = mount(html`
      ${button({ testId: 'plain' }, 'Save')} ${pagination({ page: 2, pageCount: 5 })}
      ${fieldArray({
        items: ['one'],
        legend: 'Items',
        onAdd: () => {},
        onRemove: () => {},
        renderItem: (item) => html`${item}`,
      })}
    `);
    expectParentFont(
      host,
      '[data-testid="plain"]',
      '[aria-label="Page 2"]',
      '[data-field-array-add]',
      '[data-field-array-remove]',
      'button'
    );
  });

  it('the class strings for buttons a consumer writes', () => {
    const host = mount(html`
      <button class=${menuTriggerClass()}>Actions</button>
      <button class=${menubarTriggerClass()}>File</button>
      <button class=${menuItemClass()}>Rename</button>
      <button class=${popoverTriggerClass()}>Share</button>
      <button class=${resizableStepClass()}>+</button>
    `);
    expectParentFont(host, 'button');
  });

  it('input, with and without an addon, textarea, one-time code, file and number field', () => {
    const host = mount(html``);
    configured(host, 'sb-input', { label: 'Name' });
    configured(host, 'sb-input', {
      label: 'Site',
      prefixAddon: { content: 'https://', kind: 'text' },
    });
    configured(host, 'sb-textarea', { label: 'Note' });
    configured(host, 'sb-otp-input', { label: 'Code' });
    configured(host, 'sb-file-input', { label: 'Files' });
    configured(host, 'sb-number-input', { label: 'Seats' });
    expectParentFont(
      host,
      'sb-input:first-of-type input',
      'sb-input:nth-of-type(2) input',
      'textarea',
      'sb-otp-input input',
      'sb-file-input input',
      'sb-number-input input',
      'sb-number-input button'
    );
  });

  it('the choices in the menu of a reorder list', () => {
    const host = mount(
      html`<sb-reorder-list>
        <ul>
          <li data-reorder-list-item="a">Apples</li>
        </ul>
      </sb-reorder-list>`
    );
    host.querySelector<HTMLButtonElement>('[data-reorder-list-handle]')!.click();
    expectParentFont(host, '[role="menuitem"]');
  });

  it('the date picker trigger, popup, presets and clear button', async () => {
    const host = mount(html``);
    configured(host, 'sb-date-picker', {
      label: 'Stay',
      mode: 'range',
      value: ['2026-03-10', '2026-03-12'],
    });
    host.querySelector<HTMLButtonElement>('[data-date-picker-trigger]')!.click();
    await taskEnd();
    expectParentFont(
      host,
      '[data-date-picker-trigger]',
      '[data-date-picker-prev-month]',
      '[data-date-picker-next-month]',
      '[data-date-picker-clear]',
      '[data-date-picker-preset]',
      'button'
    );
  });

  it.each([
    { label: 'Due', textEntry: true },
    { label: 'Stay', mode: 'range', textEntry: true },
  ])('the date picker text entry ($label)', (options) => {
    const host = mount(html``);
    configured(host, 'sb-date-picker', options);
    expectParentFont(host, '[data-date-picker-input]', '[data-date-picker-trigger]');
  });

  it('the declarative form', () => {
    const host = mount(html``);
    configured(host, 'sb-declarative-form', {
      cancelLabel: 'Cancel',
      fields: [
        { kind: 'input', label: 'Name', name: 'name' },
        { kind: 'textarea', label: 'Note', name: 'note' },
        { kind: 'number', label: 'Count', name: 'count' },
        { kind: 'select', label: 'Plan', name: 'plan', options: [{ label: 'Team', value: 't' }] },
      ],
      initialValues: {},
      commit: () => {},
      parse: () => ({ data: {}, success: true }),
      submitLabel: 'Submit',
    });
    expectParentFont(
      host,
      'button[type="button"]',
      'button[type="submit"]',
      'sb-input input',
      'sb-number-input input',
      'textarea',
      'select'
    );
  });

  it('the combobox input', () => {
    const host = mount(html``);
    configured(host, 'sb-combobox', { label: 'City', options: [{ label: 'Berlin', value: 'b' }] });
    expectParentFont(host, '[data-combobox-input]');
  });

  it('the command input and rows', () => {
    const host = mount(html``);
    configured(host, 'sb-command', {
      items: [{ id: 'new', label: 'New file' }],
      label: 'Commands',
    });
    expectParentFont(host, 'input[role="combobox"]', 'button[role="gridcell"]');
  });

  it('the overlay close button', () => {
    const host = mount(html``);
    configured(host, 'sb-dialog', { body: 'Text', heading: 'Details', open: true });
    expectParentFont(host, '[data-dialog-close]');
  });
});

describe('with the merge entry loaded', () => {
  it('keeps font-medium beside the inherited family', () => {
    for (const classes of [buttonClass(), menuTriggerClass(), popoverTriggerClass()]) {
      expect(classes.split(' ')).toEqual(
        expect.arrayContaining(['sb:font-medium', 'sb:font-[family-name:inherit]'])
      );
    }
    const host = mount(button({}, 'Save'));
    expect(getComputedStyle(host.querySelector('button')!).fontWeight).toBe('500');
  });

  it('keeps the family when a caller changes the weight', () => {
    const host = mount(
      html`<button class=${resizableStepClass({ class: 'font-bold' })}>+</button>`
    );
    expectParentFont(host, 'button');
  });
});
