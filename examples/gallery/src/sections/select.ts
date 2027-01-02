import {
  selectClass,
  selectContentClass,
  selectItemClass,
  selectTriggerClass,
  type SelectSize,
} from '@statebloom/ui/select';
import { defineSelect, type SelectElement } from '@statebloom/view/overlays';
import { html, signal, type TemplateResult } from '@statebloom/view';
import { readout } from '../readout.js';
import type { GallerySection } from '../section.js';

interface Option {
  readonly disabled?: boolean;
  readonly label: string;
  readonly value: string;
}

const COUNTRIES: ReadonlyArray<Option> = [
  { value: 'de', label: 'Germany' },
  { value: 'fr', label: 'France' },
  { value: 'it', label: 'Italy' },
  { value: 'es', label: 'Spain', disabled: true },
  { value: 'pt', label: 'Portugal' },
];

const TOPICS: ReadonlyArray<Option> = [
  { value: 'billing', label: 'Billing' },
  { value: 'security', label: 'Security' },
  { value: 'releases', label: 'Releases' },
  { value: 'research', label: 'Research' },
];

function items(options: ReadonlyArray<Option>): TemplateResult[] {
  return options.map(
    (option) =>
      html`<sb-select-item
        class=${selectItemClass()}
        value=${option.value}
        ?disabled=${option.disabled === true}
        >${option.label}</sb-select-item
      >`
  );
}

const SIZES: ReadonlyArray<[SelectSize, string]> = [
  ['sm', 'Small'],
  ['md', 'Medium (default)'],
  ['lg', 'Large'],
];

export const section: GallerySection = {
  id: 'select',
  title: 'Select',
  group: 'Selection',
  module: '@statebloom/ui/select',
  summary:
    'Class strings for the headless sb-select: a field-like trigger that opens a listbox of options, for one value or several. Or the native select the page wrote.',
  keys: [
    {
      keys: 'Arrow Down / Arrow Up',
      action: 'Open the list; with it open, move to the next or previous option.',
    },
    {
      keys: 'Page Down / Page Up',
      action: 'With the list open, move ten options, stopping at the ends.',
    },
    { keys: 'Home / End', action: 'With the list open, move to the first or last option.' },
    {
      keys: 'Type',
      action:
        'Move to the option whose label starts with what you typed; on a closed single select it chooses that option.',
    },
    {
      keys: 'Enter or Space',
      action:
        'Open the list; with it open, choose the highlighted option (toggle it, in a multiple select).',
    },
    {
      keys: 'Alt+Arrow Up',
      action: 'With the list open, close it, choosing the highlighted option in a single select.',
    },
    { keys: 'Escape', action: 'Close the list without choosing.' },
    {
      keys: 'Tab',
      action:
        'Choose the highlighted option, close the list and move on; a multiple select only closes.',
    },
    {
      keys: 'Arrow keys, letters, Enter and Space (on a written select)',
      action: 'Work as the browser has them in its own select.',
    },
  ],
  render: () => {
    // Registers <sb-select>, <sb-select-trigger>, <sb-select-content>, <sb-select-item>.
    defineSelect();
    const country = signal('fr');
    const city = signal('');
    const topics = signal<readonly string[]>(['security']);
    return html`<div class="sb-grid">
      <p class="sb:mt-4 sb:mb-4">
        The trigger shows the label of the chosen option in place of the text written in it. Its
        <code>textContent</code> stays that text, so read <code>value</code> of the
        <code>&lt;sb-select&gt;</code>.
      </p>
      <div class="sb-stack">
        <h3 class="sb-heading sb:text-sm sb:text-text-muted">Single, with a disabled option</h3>
        <span id="select-country-label">Country</span>
        <sb-select
          class=${selectClass()}
          name="country"
          value="fr"
          @change=${(event: Event) => country.set((event.currentTarget as SelectElement).value)}
        >
          <sb-select-trigger
            aria-labelledby="select-country-label"
            class=${selectTriggerClass()}
            data-gallery-open
            >Choose a country</sb-select-trigger
          >
          <sb-select-content aria-labelledby="select-country-label" class=${selectContentClass()}>
            ${items(COUNTRIES)}
          </sb-select-content>
        </sb-select>
        ${readout('Current value', () => country() || '(none)')}
      </div>
      <div class="sb-stack">
        <h3 class="sb-heading sb:text-sm sb:text-text-muted">Multiple</h3>
        <span id="select-topics-label">Topics</span>
        <sb-select
          class=${selectClass()}
          multiple
          name="topics"
          .values=${['security']}
          @change=${(event: Event) => topics.set((event.currentTarget as SelectElement).values)}
        >
          <sb-select-trigger
            aria-labelledby="select-topics-label"
            class=${selectTriggerClass()}
            data-gallery-open
            >Choose topics</sb-select-trigger
          >
          <sb-select-content aria-labelledby="select-topics-label" class=${selectContentClass()}>
            ${items(TOPICS)}
          </sb-select-content>
        </sb-select>
        ${readout('Current values', () => topics().join(', ') || '(none)')}
      </div>
      <div class="sb-stack">
        <h3 class="sb-heading sb:text-sm sb:text-text-muted">Nothing selected</h3>
        <span id="select-region-label">Region</span>
        <sb-select class=${selectClass()} name="region">
          <sb-select-trigger
            aria-labelledby="select-region-label"
            class=${selectTriggerClass()}
            data-gallery-open
            >Choose a region</sb-select-trigger
          >
          <sb-select-content aria-labelledby="select-region-label" class=${selectContentClass()}>
            ${items([
              { value: 'north', label: 'North' },
              { value: 'south', label: 'South' },
            ])}
          </sb-select-content>
        </sb-select>
      </div>
      <div class="sb-stack">
        <h3 class="sb-heading sb:text-sm sb:text-text-muted">Disabled</h3>
        <span id="select-plan-label">Plan</span>
        <sb-select class=${selectClass()} disabled name="plan" value="team">
          <sb-select-trigger aria-labelledby="select-plan-label" class=${selectTriggerClass()}
            >Choose a plan</sb-select-trigger
          >
          <sb-select-content aria-labelledby="select-plan-label" class=${selectContentClass()}>
            ${items([
              { value: 'free', label: 'Free' },
              { value: 'team', label: 'Team' },
            ])}
          </sb-select-content>
        </sb-select>
      </div>
      ${SIZES.map(
        ([size, title]) =>
          html`<div class="sb-stack">
            <h3 class="sb-heading sb:text-sm sb:text-text-muted">${title}</h3>
            <span id=${`select-size-${size}-label`}>Shirt size (${size})</span>
            <sb-select class=${selectClass()} name=${`size-${size}`} value="m">
              <sb-select-trigger
                aria-labelledby=${`select-size-${size}-label`}
                class=${selectTriggerClass({ size })}
                data-gallery-open
                >Choose a size</sb-select-trigger
              >
              <sb-select-content
                aria-labelledby=${`select-size-${size}-label`}
                class=${selectContentClass()}
              >
                ${items([
                  { value: 's', label: 'S' },
                  { value: 'm', label: 'M' },
                  { value: 'l', label: 'L' },
                ])}
              </sb-select-content>
            </sb-select>
          </div>`
      )}
      <div class="sb-stack">
        <h3 class="sb-heading sb:text-sm sb:text-text-muted">Written select</h3>
        <sb-select
          class=${selectClass()}
          @change=${(event: Event) => city.set((event.currentTarget as SelectElement).value)}
        >
          <label class="sb-stack">
            City
            <select name="city">
              <option value="">Choose a city</option>
              <option value="bgo">Bergen</option>
              <option value="osl">Oslo</option>
              <option value="trd" disabled>Trondheim</option>
            </select>
          </label>
        </sb-select>
        ${readout('Current value', () => city() || '(none)')}
      </div>
    </div>`;
  },
};
