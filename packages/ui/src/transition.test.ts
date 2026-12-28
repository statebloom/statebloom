// An element that takes over markup already on the page gives it a look and a state in one step, which
// must not fade in from the browser's own look, or from "off". The user's own change does fade.
import './test-setup.js';
import { defineRadioGroup, defineToggleGroup } from '@statebloom/view/primitives';
import { afterEach, beforeAll, expect, it } from 'vitest';
import { userEvent } from 'vitest/browser';
import { defineCheckbox } from './checkbox.js';
import { loadStyles } from './elements.test.support.js';
import { radioCardClass } from './radio-card.js';
import { segmentedItemClass } from './segmented-control.js';
import { defineSwitch } from './switch.js';

beforeAll(async () => {
  await loadStyles();
  await userEvent.unhover(document.body);
});
afterEach(() => document.body.replaceChildren());

const frame = (): Promise<number> => new Promise((resolve) => requestAnimationFrame(resolve));

it('an upgrade of markup on the page starts no transition, and a later change does', async () => {
  document.body.innerHTML = `
    <sb-switch><label><input type="checkbox" checked> On</label></sb-switch>
    <sb-checkbox><label><input type="checkbox" checked> Checked</label></sb-checkbox>
    <sb-radio-group value="a" aria-label="Plan">
      <sb-radio class="${radioCardClass()}" value="a">A</sb-radio>
    </sb-radio-group>
    <sb-toggle-group type="single" value="a" aria-label="Range">
      <sb-toggle class="${segmentedItemClass()}" value="a">A</sb-toggle>
    </sb-toggle-group>`;
  await frame();
  await frame();
  const started: string[] = [];
  document.addEventListener('transitionrun', (event) => {
    started.push(`${(event.target as Element).localName} ${event.propertyName}`);
  });
  for (const define of [defineSwitch, defineCheckbox, defineRadioGroup, defineToggleGroup]) {
    define();
  }
  await frame();
  await frame();
  await frame();
  expect(started).toEqual([]);

  await userEvent.click(document.querySelector('sb-checkbox input')!);
  await expect.poll(() => started).toContain('input background-color');
});
