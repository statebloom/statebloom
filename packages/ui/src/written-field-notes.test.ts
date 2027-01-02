// A hint and an error a server wrote as `<p>` elements beside a control the author wrote (ADR-0041 §4,
// #1183). Before the elements are defined the page is what it is without scripts.
import './test-setup.js';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { defineCheckbox } from './checkbox.js';
import { loadStyles } from './elements.test.support.js';
import { defineFileInput } from './file-input.js';
import { defineInput } from './input.js';
import { defineSlider } from './slider.js';
import { defineSwitch } from './switch.js';
import { defineTextarea } from './textarea.js';

const fields = [
  { control: '<input', define: defineInput, name: 'input', rest: '>' },
  { control: '<textarea', define: defineTextarea, name: 'textarea', rest: '></textarea>' },
  { control: '<input type="checkbox"', define: defineCheckbox, name: 'checkbox', rest: '>' },
  { control: '<input type="checkbox"', define: defineSwitch, name: 'switch', rest: '>' },
  { control: '<input type="file"', define: defineFileInput, name: 'file', rest: '>' },
  { control: '<input type="range"', define: defineSlider, name: 'slider', rest: '>' },
] as const;

beforeAll(async () => {
  await loadStyles();
  document.body.innerHTML = fields
    .map(
      ({ control, name, rest }) => `<zn-${name} invalid>
        <label>Label ${control} name="${name}" aria-invalid="true"
          aria-describedby="${name}-hint ${name}-error"${rest}</label>
        <p id="${name}-hint">Hint ${name}</p>
        <p id="${name}-error">Error ${name}</p>
      </zn-${name}>`
    )
    .join('');
});
afterAll(() => document.body.replaceChildren());

function expectNotes(name: string): void {
  const tag = document.querySelector<HTMLElement>(`zn-${name}`)!;
  const control = tag.querySelector('input, textarea')!;
  expect(control).toHaveAccessibleDescription(`Hint ${name} Error ${name}`);
  expect([...tag.querySelectorAll('p')].map((p) => p.textContent)).toEqual([
    `Hint ${name}`,
    `Error ${name}`,
  ]);
  for (const p of tag.querySelectorAll('p')) expect(p).toBeVisible();
}

describe('a hint and an error written in HTML', () => {
  it.each(fields)('$name: shown and tied without scripts, and once with them', async (field) => {
    expectNotes(field.name);

    field.define(`zn-${field.name}`);
    await new Promise((done) => setTimeout(done));

    expectNotes(field.name);
    const tag = document.querySelector(`zn-${field.name}`)!;
    const [hint, error] = tag.querySelectorAll('p');
    const label = tag.querySelector('label')!;
    expect(hint!.getBoundingClientRect().top).toBeGreaterThanOrEqual(
      label.getBoundingClientRect().bottom
    );
    expect(getComputedStyle(error!).color).not.toBe(getComputedStyle(hint!).color);
  });
});
