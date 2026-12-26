import { button } from '@statebloom/ui/button';
import { defineInput, type InputConfiguration } from '@statebloom/ui/input';
import { html, signal } from '@statebloom/view/view';
import { live } from '../live.js';
import { readout } from '../readout.js';
import type { GallerySection } from '../section.js';

const FIELDS: ReadonlyArray<[string, InputConfiguration]> = [
  [
    'Default',
    {
      label: 'Full name',
      name: 'full-name',
      autocomplete: 'name',
      placeholder: 'Maya Okafor',
      hint: 'As it appears on your account.',
    },
  ],
  [
    'Invalid',
    {
      label: 'Email',
      name: 'email',
      type: 'email',
      autocomplete: 'email',
      value: 'maya@example',
      invalid: true,
      errorMessage: 'Enter an email address with a domain, such as name@example.com.',
    },
  ],
  [
    'Disabled',
    {
      label: 'Workspace',
      name: 'workspace',
      value: 'Research',
      disabled: true,
      hint: 'Set by your administrator.',
    },
  ],
];

const TYPES: ReadonlyArray<[string, InputConfiguration]> = [
  ['Text', { label: 'Project name', name: 'project', placeholder: 'Analytical engine' }],
  [
    'Email',
    {
      label: 'Email address',
      name: 'contact-email',
      type: 'email',
      autocomplete: 'email',
      placeholder: 'ada@example.com',
    },
  ],
  ['Search', { label: 'Search projects', name: 'q', type: 'search', placeholder: 'Search' }],
  [
    'Telephone',
    { label: 'Phone', name: 'phone', type: 'tel', autocomplete: 'tel', inputMode: 'tel' },
  ],
  [
    'URL',
    {
      label: 'Website',
      name: 'website',
      type: 'url',
      autocomplete: 'url',
      placeholder: 'https://example.com',
    },
  ],
  [
    'Maximum length, with the limit in the hint',
    {
      label: 'Display name',
      name: 'display-name',
      autocomplete: 'nickname',
      maxLength: 12,
      hint: 'Up to 12 characters.',
      value: 'Maya',
    },
  ],
  [
    'Required',
    { label: 'Team name', name: 'team', required: true, hint: 'Every team needs a name.' },
  ],
  ['Hidden label', { label: 'Filter', name: 'filter', hideLabel: true, placeholder: 'Filter' }],
];

/** A password field whose Show/Hide button flips `type`; the typed text stays (uncontrolled). */
function passwordField(): HTMLElement {
  const revealed = signal(false);
  return live(
    () =>
      html`<sb-input
        .configuration=${
          {
            // `autocomplete` keeps the field secret while it is shown as text.
            autocomplete: 'new-password',
            hint: 'Use at least 12 characters.',
            label: 'Password',
            name: 'password',
            suffixAddon: {
              content: button(
                {
                  on: { click: () => revealed.set(!revealed()) },
                  size: 'sm',
                  variant: 'ghost',
                },
                revealed() ? 'Hide' : 'Show'
              ),
              kind: 'action',
            },
            type: revealed() ? 'text' : 'password',
          } satisfies InputConfiguration
        }
      ></sb-input>`
  );
}

/** A controlled field: the Reset button pushes a new value into the control. */
function controlledField(): HTMLElement {
  const value = signal('Maya Okafor');
  const wrapper = document.createElement('div');
  wrapper.className = 'gallery-stack gallery-narrow';
  const field = live(
    () =>
      html`<sb-input
        .configuration=${
          {
            autocomplete: 'nickname',
            controlled: true,
            label: 'Display name',
            onInput: (next: string) => value.set(next),
            value: value(),
          } satisfies InputConfiguration
        }
      ></sb-input>`
  );
  const actions = live(
    () =>
      html`<div class="gallery-row">
        ${button({ on: { click: () => value.set('Maya Okafor') }, variant: 'outline' }, 'Reset')}
        ${button({ on: { click: () => value.set('') }, variant: 'outline' }, 'Clear')}
      </div>`
  );
  wrapper.append(
    field,
    actions,
    readout('Value', () => JSON.stringify(value()))
  );
  return wrapper;
}

const SIZES: ReadonlyArray<[string, InputConfiguration]> = [
  [
    'Small',
    {
      label: 'City',
      name: 'city',
      autocomplete: 'address-level2',
      placeholder: 'London',
      size: 'sm',
    },
  ],
  [
    'Medium (default)',
    {
      label: 'Region',
      name: 'region',
      autocomplete: 'address-level1',
      placeholder: 'Greater London',
    },
  ],
  [
    'Large',
    {
      label: 'Country',
      name: 'country',
      autocomplete: 'country-name',
      placeholder: 'United Kingdom',
      size: 'lg',
    },
  ],
];

export const section: GallerySection = {
  id: 'input',
  title: 'Input',
  group: 'Forms',
  module: '@statebloom/ui/input',
  summary:
    'A labelled single-line text field, form-associated, with hint text and an error message wired to the control.',
  keys: [
    { keys: 'Tab / Shift+Tab', action: 'Move to the next or previous field.' },
    { keys: 'Enter', action: 'Submit the form the field is in, when it has one.' },
  ],
  render: () => {
    // Registers <sb-input>. Idempotent, so another section may call it too.
    defineInput();
    const cell = ([label, configuration]: [string, InputConfiguration]) =>
      html`<div class="gallery-stack gallery-narrow">
        <h3 class="gallery-label">${label}</h3>
        <sb-input .configuration=${configuration}></sb-input>
      </div>`;
    return html`<div class="gallery-stack">
      <div class="gallery-grid">${FIELDS.map(cell)}</div>
      <h3 class="gallery-label">Types, length, required</h3>
      <div class="gallery-grid">${TYPES.map(cell)}</div>
      <h3 class="gallery-label">Sizes</h3>
      <div class="gallery-grid">${SIZES.map(cell)}</div>
      <div class="gallery-grid">
        <div class="gallery-stack gallery-narrow">
          <h3 class="gallery-label">Password with a show/hide toggle</h3>
          ${passwordField()}
        </div>
        <div class="gallery-stack gallery-narrow">
          <h3 class="gallery-label">Controlled</h3>
          ${controlledField()}
        </div>
      </div>
    </div>`;
  },
};
