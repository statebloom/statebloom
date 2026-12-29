import { defineNumberInput, numberInput } from '@statebloom/ui/number-input';
import { html, signal } from '@statebloom/view';
import { live } from '../live.js';
import { readout } from '../readout.js';
import type { GallerySection } from '../section.js';

export const section: GallerySection = {
  id: 'number-input',
  title: 'Number input',
  group: 'Forms',
  module: '@statebloom/ui/number-input',
  summary:
    'A field that reads and writes a number as the locale does, with buttons and keys that step it.',
  keys: [
    { keys: 'Arrow Up / Arrow Down', action: 'Increase or decrease the number by one step.' },
    { keys: 'Page Up / Page Down', action: 'Increase or decrease it by the large step.' },
    { keys: 'Home / End', action: 'Move in the text, as in any text field.' },
    { keys: 'Enter', action: 'Commit the number and submit the form.' },
  ],
  render: () => {
    defineNumberInput(); // registers <sb-number-input>
    const seats = signal<number | null>(4);
    return html`<div class="sb-stack">
      <div class="sb-stack sb:w-full sb:max-w-sm">
        <h3 class="sb-heading sb:text-sm sb:text-text-muted">Whole numbers with limits</h3>
        ${live(() =>
          numberInput({
            hint: 'From 1 to 12.',
            label: 'Seats',
            locale: 'en',
            max: 12,
            min: 1,
            onInput: (value) => seats.set(value),
            step: 1,
            value: seats(),
          })
        )}
        ${readout('Value', () => String(seats()))}
      </div>
      <div class="sb-grid">
        <div class="sb-stack">
          <h3 class="sb-heading sb:text-sm sb:text-text-muted">A currency</h3>
          ${numberInput({
            defaultValue: 1234.5,
            formatOptions: { currency: 'EUR', style: 'currency' },
            label: 'Budget',
            largeStep: 100,
            locale: 'en',
          })}
        </div>
        <div class="sb-stack">
          <h3 class="sb-heading sb:text-sm sb:text-text-muted">German, at its minimum</h3>
          ${numberInput({
            defaultValue: 0,
            hint: 'In kilograms, such as 2,5.',
            label: 'Weight',
            locale: 'de',
            min: 0,
            step: 0.5,
          })}
        </div>
        <div class="sb-stack">
          <h3 class="sb-heading sb:text-sm sb:text-text-muted">
            Required, with an error of the page
          </h3>
          ${numberInput({
            errorMessage: 'Enter how many you need.',
            invalid: true,
            label: 'Quantity',
            locale: 'en',
            required: true,
          })}
        </div>
        <div class="sb-stack">
          <h3 class="sb-heading sb:text-sm sb:text-text-muted">Disabled</h3>
          ${numberInput({ defaultValue: 10, disabled: true, label: 'Licenses', locale: 'en' })}
        </div>
      </div>
    </div>`;
  },
};
