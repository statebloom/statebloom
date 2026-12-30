// `<sb-date-picker>` from HTML alone, its name and description, and `datePicker()` in a template.
import './test-setup.js';
import axe from 'axe-core';
import { render } from '@statebloom/view';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { page, userEvent } from 'vitest/browser';
import { datePicker, defineDatePicker } from './date-picker.js';
import { renderInto } from './declared.test.support.js';
import { loadStyles } from './elements.test.support.js';

beforeAll(async () => {
  await loadStyles();
  defineDatePicker();
});
afterEach(() => document.body.replaceChildren());

const entries = () => [...new FormData(document.querySelector('form')!)];
const pickers = () => [...document.querySelectorAll('sb-date-picker')];
/** The text a control's `aria-describedby` stands for. */
const described = (control: Element): string[] =>
  (control.getAttribute('aria-describedby') ?? '')
    .split(' ')
    .map((id) => document.getElementById(id)!.textContent.trim());

describe('attributes', () => {
  it('give a date or a range, and a reset restores them', () => {
    document.body.innerHTML = `<form>
      <sb-date-picker label="Due" name="due" value="2026-06-20" locale="en-US"></sb-date-picker>
      <sb-date-picker label="Stay" name="stay" mode="range" locale="en-US"
        value-start="2026-06-20" value-end="2026-06-26"></sb-date-picker>
      <sb-date-picker label="Half" name="half" mode="range" value-start="2026-06-20"></sb-date-picker>
    </form>`;
    const [due, stay, half] = pickers();
    expect(due!.querySelector('button')!.textContent.trim()).toBe('Jun 20, 2026');
    expect(stay!.value).toEqual(['2026-06-20', '2026-06-26']);
    expect(half!.value).toEqual(['', '']);
    const initial = entries();
    expect(initial).toEqual([
      ['due', '2026-06-20'],
      ['stay-start', '2026-06-20'],
      ['stay-end', '2026-06-26'],
      ['half-start', ''],
      ['half-end', ''],
    ]);
    due!.value = '2026-07-01';
    stay!.value = ['2026-08-02', '2026-08-01'];
    expect(entries().slice(0, 3)).toEqual([
      ['due', '2026-07-01'],
      ['stay-start', '2026-08-01'],
      ['stay-end', '2026-08-02'],
    ]);
    document.querySelector('form')!.reset();
    expect(entries()).toEqual(initial);
  });

  it('refuse a typed date outside `min` and `max`, and keep a written one as invalid', async () => {
    document.body.innerHTML =
      '<sb-date-picker label="Due" text-entry min="2026-06-01" max="2026-06-30"></sb-date-picker>';
    const [el] = pickers();
    await userEvent.fill(el!.querySelector('input')!, '2026-07-01');
    await userEvent.tab();
    expect(el!.value).toBe('');
    expect(el!.validity.customError).toBe(true);
    el!.value = '2026-07-02';
    expect(el!.value).toBe('2026-07-02');
    expect(el!.validity.customError).toBe(false);
    expect(el!.validity.rangeOverflow).toBe(true);
  });
});

describe('name and description', () => {
  it.each(['', 'text-entry', 'mode="range"', 'mode="range" text-entry'])(
    'come from the page as well: <sb-date-picker %s>',
    async (attributes) => {
      document.body.innerHTML = `
        <h2 id="due">By id</h2><p id="more">A workday.</p>
        <sb-date-picker ${attributes} labelledby="due" describedby="more" hint="Not a Sunday."
          invalid error-message="Too early."></sb-date-picker>
        <label for="b">By label</label><sb-date-picker ${attributes} id="b"></sb-date-picker>
        <label id="c-label" for="c">By label with an id</label>
        <sb-date-picker ${attributes} id="c"></sb-date-picker>`;
      const range = attributes.includes('range') && attributes.includes('text-entry');
      const role = range ? 'group' : attributes.includes('text-entry') ? 'textbox' : 'button';
      for (const [index, name] of ['By id', 'By label', 'By label with an id'].entries()) {
        const exact = role === 'button' ? `${name} Choose date` : name;
        const control = page.getByRole(role, { exact: true, name: exact }).element();
        expect(pickers()[index]!.contains(control)).toBe(true);
      }
      const texts = described(pickers()[0]!.querySelector('[data-date-picker-input], button')!);
      expect(texts.slice(0, 2)).toEqual(['A workday.', 'Not a Sunday.']);
      expect(texts.at(-1)).toBe('Too early.');
      const { violations } = await axe.run(document.body, {
        rules: { region: { enabled: false } },
      });
      expect(violations.map(({ id }) => id)).toEqual([]);
      // The label's own click would open the calendar.
      await userEvent.click(document.querySelector('[for="b"]')!);
      expect(pickers()[1]!.contains(document.activeElement)).toBe(true);
      expect(document.querySelector('[role="dialog"]')).toBeNull();
    }
  );
});

describe('datePicker()', () => {
  it('reports a picked date with the calendar closed and focus back', async () => {
    const seen: unknown[] = [];
    const host = renderInto(
      datePicker({
        defaultValue: '2026-06-10',
        label: 'Due',
        onChange: (value) =>
          seen.push(value, document.activeElement?.hasAttribute('data-date-picker-trigger')),
      })
    );
    await userEvent.click(host.querySelector('[data-date-picker-trigger]')!);
    await userEvent.click(host.querySelector('[data-date="2026-06-15"]')!);
    expect(seen).toEqual(['2026-06-15', true]);
    // The same date again changes nothing, so nothing is reported.
    await userEvent.click(host.querySelector('[data-date-picker-trigger]')!);
    await userEvent.click(host.querySelector('[data-date="2026-06-15"]')!);
    expect(seen).toHaveLength(2);
    expect(host.querySelector('[role="dialog"]')).toBeNull();
  });

  it('undoes a choice the host refused, and keeps unfinished text over a render', async () => {
    const onChange = vi.fn();
    const template = () =>
      datePicker({ label: 'Due', onChange, textEntry: true, value: '2026-06-10' });
    const host = renderInto(template());
    const input = host.querySelector('input')!;
    await userEvent.fill(input, '2026-06');
    render(template(), host);
    await host.querySelector('sb-date-picker')!.updateComplete;
    expect(input.value).toBe('2026-06');
    await userEvent.fill(input, '2026-06-11');
    await userEvent.keyboard('{Enter}');
    expect(onChange).toHaveBeenCalledOnce();
    render(template(), host);
    await expect.poll(() => input.value).toBe('2026-06-10');
  });
});
