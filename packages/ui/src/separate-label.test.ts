// A `<label for>` beside an authored control looks like one that wraps it (#1042).
import './test-setup.js';
import { beforeAll, describe, expect, it } from 'vitest';
import { defineCheckbox } from './checkbox.js';
import { defineFileInput } from './file-input.js';
import { defineInput } from './input.js';
import { defineSlider } from './slider.js';
import { defineSwitch } from './switch.js';
import { defineTextarea } from './textarea.js';

beforeAll(async () => {
  const sheet = document.createElement('link');
  sheet.rel = 'stylesheet';
  sheet.href = new URL('../styles.css', import.meta.url).href;
  const loaded = new Promise((resolve, reject) => {
    sheet.addEventListener('load', resolve);
    sheet.addEventListener('error', reject);
  });
  // The class of an author's own.
  const own = document.createElement('style');
  own.textContent = '.own { color: rgb(1, 2, 3); }';
  document.head.append(sheet, own);
  await loaded;
  defineCheckbox();
  defineFileInput();
  defineInput();
  defineSlider();
  defineSwitch();
  defineTextarea();
});

const look = (label: Element): string => {
  const { color, fontSize, fontWeight } = getComputedStyle(label);
  return `${fontSize} ${fontWeight} ${color}`;
};

describe.each([
  ['sb-input', '<input id="c">'],
  ['sb-textarea', '<textarea id="c"></textarea>'],
  ['sb-checkbox', '<input type="checkbox" id="c">'],
  ['sb-switch', '<input type="checkbox" id="c">'],
  ['sb-slider', '<input type="range" id="c">'],
  ['sb-file-input', '<input type="file" id="c">'],
])('<%s> with an authored control', (tag, control) => {
  it('styles a separate label as a wrapping one, and a class of the author wins', () => {
    document.body.innerHTML = `
      <${tag}><label>Name ${control.replace('id="c"', '')}</label></${tag}>
      <${tag}><label for="c">Name</label>${control}<label for="c" class="own">Own</label></${tag}>`;
    const [wrapping, separate, own] = document.querySelectorAll('label');
    expect(look(separate!)).toBe(look(wrapping!));
    expect(getComputedStyle(own!).color).toBe('rgb(1, 2, 3)');
  });
});
