// What a form gets from `<sb-slider>` and gives back to it. The conformance suite
// (`form-control.conformance.test.ts`) covers what every control has in common; this is the slider's own
// part: the two entries of a range, and the states it takes back.
import './test-setup.js';
import { afterEach, beforeAll, expect, it, vi } from 'vitest';
import { defineSlider, type SliderElement } from './slider.js';

beforeAll(() => defineSlider());
afterEach(() => document.body.replaceChildren());

function mount(options: Partial<SliderElement>): SliderElement {
  const form = document.createElement('form');
  const el = Object.assign(document.createElement('sb-slider'), { label: 'Level', ...options });
  form.append(el);
  document.body.append(form);
  return el;
}
const entries = (el: SliderElement) => [...new FormData(el.form!)];
const RANGE = { defaultValue: [20, 60] as const, mode: 'range' as const };

it('a range submits one entry per thumb, and nothing without a name or while disabled', () => {
  const el = mount({ ...RANGE, name: 'w' });
  expect(entries(el)).toEqual([
    ['w-lower', '20'],
    ['w-upper', '60'],
  ]);
  el.disabled = true;
  expect(entries(el)).toEqual([]);
  el.disabled = false;
  el.name = '';
  expect(entries(el)).toEqual([]);
});

it('a fieldset makes the thumb inert', async () => {
  const el = mount({ defaultValue: 20 });
  const fieldset = document.createElement('fieldset');
  el.replaceWith(fieldset);
  fieldset.append(el);
  fieldset.disabled = true;
  await el.updateComplete;
  const thumb = el.querySelector('[role="slider"]')!;
  expect(thumb.getAttribute('aria-disabled')).toBe('true');
  thumb.dispatchEvent(new KeyboardEvent('keydown', { bubbles: true, key: 'ArrowRight' }));
  expect(el.value).toBe(20);
});

it('restores a value into its limits, reports nothing and keeps the default', () => {
  const el = mount({ defaultValue: 20, max: 80, min: 10 });
  const heard = vi.fn();
  el.addEventListener('input', heard);
  el.formStateRestoreCallback('55', 'restore');
  expect(el.value).toBe(55);
  el.formStateRestoreCallback('500', 'restore');
  expect(el.value).toBe(80);
  el.form!.reset();
  expect(el.value).toBe(20);
  expect(heard).not.toHaveBeenCalled();
});

it.each([null, '', ' ', 'nope', 'Infinity', '"30"', '[30,70]'])(
  'one value ignores the state %j',
  (state) => {
    const el = mount({ defaultValue: 20 });
    el.formStateRestoreCallback(state, 'restore');
    expect(el.value).toBe(20);
  }
);

it.each(['30', '[30]', '[70,30]', '["30","70"]', '[30,null]', 'nope'])(
  'a range ignores the state %s',
  (state) => {
    const el = mount(RANGE);
    el.formStateRestoreCallback(state, 'restore');
    expect(el.value).toEqual([20, 60]);
  }
);

it('a value that does not fit the mode gives the default', () => {
  const el = mount(RANGE);
  el.value = 40;
  expect(el.value).toEqual([20, 60]);
  el.mode = 'single';
  expect(el.value).toBe(40);
  el.value = [1, 2];
  expect(el.value).toBe(0); // the default is a range, so `min`
});

it('the thumbs carry the name the slider submits under', async () => {
  const el = mount({ ...RANGE, name: 'a' });
  const names = () =>
    Array.from(el.querySelectorAll('[role="slider"]'), (thumb) => thumb.getAttribute('data-name'));
  expect(names()).toEqual(['a', 'a']);
  el.setAttribute('name', 'b');
  await el.updateComplete;
  expect(names()).toEqual(['b', 'b']);
});
