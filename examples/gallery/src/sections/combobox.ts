import { combobox, defineCombobox, type ComboboxOption } from '@statebloom/view/overlays';
import { html, ref, signal } from '@statebloom/view/view';
import { live } from '../live.js';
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

// The element renders its own field, so the overlay marker the browser check looks for goes onto it once
// it is there.
const markField = (demo?: Element): void => {
  queueMicrotask(() =>
    demo?.querySelector('[data-combobox-input]')?.setAttribute('data-gallery-open', 'ArrowDown')
  );
};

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
    return html`<div class="gallery-stack">
      <p>
        The list opens when you click or tap the field or its button, type in the field or press the
        down arrow key. Escape closes it.
      </p>
      <div class="gallery-grid">
        <div class="gallery-stack" ${ref(markField)}>
          <h3 class="gallery-label">Filtering as you type</h3>
          ${live(() =>
            combobox({
              emptyLabel: 'No city matches',
              label: 'City',
              name: 'city',
              onChange: (value) => city.set(value),
              options: CITIES,
              placeholder: 'Type to filter, for example “ber”',
              value: city(),
            })
          )}
          ${readout('Current value', () => city() || '(none)')}
        </div>
        <div class="gallery-stack" ${ref(markField)}>
          <h3 class="gallery-label">Empty result</h3>
          ${combobox({
            emptyLabel: 'No archived cities',
            label: 'Archived city',
            options: [],
            placeholder: 'Type or press the down arrow',
          })}
        </div>
        <div class="gallery-stack">
          <h3 class="gallery-label">Disabled</h3>
          <sb-combobox disabled label="Office city" value="lis" .options=${CITIES}></sb-combobox>
        </div>
      </div>
    </div>`;
  },
};
