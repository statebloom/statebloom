import {
  defineCombobox,
  type ComboboxConfiguration,
  type ComboboxOption,
} from '@statebloom/view/overlays';
import { html, signal } from '@statebloom/view/view';
import { readout } from '../readout.js';
import type { GallerySection } from '../section.js';

const CITIES: ReadonlyArray<ComboboxOption> = [
  { value: 'ams', label: 'Amsterdam' },
  { value: 'ath', label: 'Athens' },
  { value: 'ber', label: 'Berlin' },
  { value: 'bru', label: 'Brussels' },
  { value: 'cph', label: 'Copenhagen' },
  { value: 'dub', label: 'Dublin' },
  { value: 'lis', label: 'Lisbon' },
  { value: 'mad', label: 'Madrid' },
];

/**
 * An `<sb-combobox>` that can be opened. The element renders its own field, so the overlay marker the
 * browser check looks for goes onto it once `configuration` has rendered it.
 */
function openable(configuration: ComboboxConfiguration): HTMLElement {
  const element = document.createElement('sb-combobox');
  element.configuration = configuration;
  element.querySelector('[data-combobox-input]')?.setAttribute('data-gallery-open', 'ArrowDown');
  return element;
}

export const section: GallerySection = {
  id: 'combobox',
  title: 'Combobox',
  group: 'Selection',
  module: '@statebloom/view/overlays',
  summary:
    'A text field that filters a list of options as you type and commits the chosen value; the element renders and styles its own field and list.',
  keys: [
    { keys: 'Type', action: 'Filter the options by what you typed.' },
    {
      keys: 'Arrow Down',
      action: 'Open the list on the chosen or first option, or move to the next option.',
    },
    {
      keys: 'Arrow Up',
      action: 'Open the list on the chosen or last option, or move to the previous option.',
    },
    { keys: 'Enter', action: 'Choose the active option.' },
    { keys: 'Escape', action: 'Close the list.' },
  ],
  render: () => {
    defineCombobox(); // registers <sb-combobox>
    const city = signal('ber');
    const filtering: ComboboxConfiguration = {
      label: 'City',
      name: 'city',
      noMatchLabel: 'No city matches',
      onChange: (value) => city.set(value),
      options: CITIES,
      placeholder: 'Type to filter, for example “ber”',
      value: 'ber',
    };
    const empty: ComboboxConfiguration = {
      label: 'Archived city',
      noMatchLabel: 'No archived cities',
      options: [],
      placeholder: 'Type or press the down arrow',
    };
    const disabled: ComboboxConfiguration = {
      disabled: true,
      label: 'Office city',
      options: CITIES,
      value: 'lis',
    };
    return html`<div class="gallery-stack">
      <p>
        The list opens when you click or tap the field or its button, type in the field or press the
        down arrow key. Escape closes it.
      </p>
      <div class="gallery-grid">
        <div class="gallery-stack">
          <h3 class="gallery-label">Filtering as you type</h3>
          ${openable(filtering)} ${readout('Current value', () => city() || '(none)')}
        </div>
        <div class="gallery-stack">
          <h3 class="gallery-label">Empty result</h3>
          ${openable(empty)}
        </div>
        <div class="gallery-stack">
          <h3 class="gallery-label">Disabled</h3>
          <sb-combobox .configuration=${disabled}></sb-combobox>
        </div>
      </div>
    </div>`;
  },
};
