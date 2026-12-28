// `<sb-checkbox>` from HTML alone: around a checkbox the author wrote, and with attributes.
import './test-setup.js';
import axe from 'axe-core';
import { afterEach, beforeAll, describe, expect, it } from 'vitest';
import { page, userEvent } from 'vitest/browser';
import { defineCheckbox } from './checkbox.js';
import { loadStyles } from './elements.test.support.js';

beforeAll(async () => {
  await loadStyles();
  defineCheckbox();
});
afterEach(() => document.body.replaceChildren());

function mount(markup: string) {
  document.body.innerHTML = `<form>${markup}</form>`;
  return document.querySelector('sb-checkbox')!;
}
const byName = (name: string) => page.getByRole('checkbox', { exact: true, name }).element();
const entries = () => [...new FormData(document.querySelector('form')!)];
const described = (box: Element): string =>
  (box.getAttribute('aria-describedby') ?? '')
    .split(' ')
    .map((id) => document.getElementById(id)?.textContent?.trim())
    .join(' ');

describe('a checkbox the author wrote', () => {
  const MARKUP = `<p id="more">You can change it later.</p>
    <sb-checkbox describedby="more" error-message="Please accept.">
      <label><input type="checkbox" name="terms" required> Terms</label>
    </sb-checkbox>`;

  it('keeps its node, name and form value, and gets the look', async () => {
    const el = mount(MARKUP);
    const input = document.querySelector('input')!;
    expect(byName('Terms')).toBe(input);
    expect(getComputedStyle(input).appearance).toBe('none');
    expect(input.getBoundingClientRect().width).toBe(20);
    expect(el.checkValidity()).toBe(false);
    await userEvent.click(document.querySelector('label')!);
    expect([el.checked, input.checked]).toEqual([true, true]);
    expect(entries()).toEqual([['terms', 'on']]);
    expect(el.checkValidity()).toBe(true);
  });

  it('is described by the page and by its error, which is announced', async () => {
    const el = mount(MARKUP);
    const input = document.querySelector('input')!;
    expect(described(input)).toBe('You can change it later.');
    el.invalid = true;
    await el.updateComplete;
    expect(input).toHaveAttribute('aria-invalid', 'true');
    expect(described(input)).toBe('You can change it later. Please accept.');
    expect(page.getByRole('alert').element().textContent.trim()).toBe('Please accept.');
    const { violations } = await axe.run(el, { rules: { region: { enabled: false } } });
    expect(violations.map(({ id }) => id)).toEqual([]);
    el.invalid = false;
    await el.updateComplete;
    expect(input).not.toHaveAttribute('aria-invalid');
    expect(described(input)).toBe('You can change it later.');
  });

  it('takes the mixed state, which the user’s click clears', async () => {
    const el = mount(MARKUP);
    const input = document.querySelector('input')!;
    el.indeterminate = true;
    expect(input.indeterminate).toBe(true);
    await userEvent.click(input);
    expect([el.indeterminate, el.checked]).toEqual([false, true]);
  });
});

describe('attributes', () => {
  it('render a labelled, described box that submits its value', async () => {
    const el = mount(
      `<p id="more">Weekly.</p><sb-checkbox label="News" describedby="more" name="news" value="yes"
        checked invalid error-message="Not available."></sb-checkbox>`
    );
    const box = byName('News');
    expect(el.contains(box)).toBe(true);
    expect(described(box)).toBe('Weekly. Not available.');
    expect(entries()).toEqual([['news', 'yes']]);
    await userEvent.click(box);
    expect(entries()).toEqual([]);
  });

  it('take the name from outside: `labelledby`, or a label whose click toggles the box', async () => {
    const el = mount(`<span id="n">By id</span><sb-checkbox labelledby="n"></sb-checkbox>`);
    expect(el.contains(byName('By id'))).toBe(true);
    const other = mount(`<label for="c">Outside</label><sb-checkbox id="c"></sb-checkbox>`);
    expect(other.contains(byName('Outside'))).toBe(true);
    await userEvent.click(document.querySelector('label')!);
    expect(other.checked).toBe(true);
  });
});
