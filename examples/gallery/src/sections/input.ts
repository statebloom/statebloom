import { button } from '@statebloom/ui/button';
import { defineInput, input } from '@statebloom/ui/input';
import { html, signal } from '@statebloom/view';
import { live } from '../live.js';
import { readout } from '../readout.js';
import type { GallerySection } from '../section.js';

type Options = Parameters<typeof input>[0];

const FIELDS: ReadonlyArray<[string, Options]> = [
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
      defaultValue: 'maya@example',
      invalid: true,
      errorMessage: 'Enter an email address with a domain, such as name@example.com.',
    },
  ],
  [
    'Disabled',
    {
      label: 'Workspace',
      name: 'workspace',
      defaultValue: 'Research',
      disabled: true,
      hint: 'Set by your administrator.',
    },
  ],
];

const TYPES: ReadonlyArray<[string, Options]> = [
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
      defaultValue: 'Maya',
    },
  ],
  [
    'Required',
    { label: 'Team name', name: 'team', required: true, hint: 'Every team needs a name.' },
  ],
  ['Hidden label', { label: 'Filter', name: 'filter', hideLabel: true, placeholder: 'Filter' }],
];

/** A password field whose Show/Hide button flips `type`; the typed text stays. */
function passwordField(): HTMLElement {
  const revealed = signal(false);
  return live(() =>
    input({
      // `autocomplete` keeps the field secret while it is shown as text.
      autocomplete: 'new-password',
      hint: 'Use at least 12 characters.',
      label: 'Password',
      name: 'password',
      suffixAddon: {
        content: button(
          { onClick: () => revealed.set(!revealed()), size: 'sm', variant: 'ghost' },
          revealed() ? 'Hide' : 'Show'
        ),
        kind: 'action',
      },
      type: revealed() ? 'text' : 'password',
    })
  );
}

/** A field driven by a signal: the Reset button writes a new `value` into the control. */
function drivenField(): HTMLElement {
  const value = signal('Maya Okafor');
  const wrapper = document.createElement('div');
  wrapper.className = 'sb-stack sb:w-full sb:max-w-sm';
  const field = live(() =>
    input({
      autocomplete: 'nickname',
      label: 'Display name',
      onInput: (next) => value.set(next),
      value: value(),
    })
  );
  const actions = live(
    () =>
      html`<div class="sb-cluster">
        ${button({ onClick: () => value.set('Maya Okafor'), variant: 'outline' }, 'Reset')}
        ${button({ onClick: () => value.set(''), variant: 'outline' }, 'Clear')}
      </div>`
  );
  wrapper.append(
    field,
    actions,
    readout('Value', () => JSON.stringify(value()))
  );
  return wrapper;
}

const SIZES: ReadonlyArray<[string, Options]> = [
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
    'A labelled single-line text field with hint text and an error message, rendered by the element or around your own <input>.',
  keys: [
    { keys: 'Tab / Shift+Tab', action: 'Move to the next or previous field.' },
    { keys: 'Enter', action: 'Submit the form the field is in, when it has one.' },
  ],
  render: () => {
    // Registers <sb-input>. Idempotent, so another section may call it too.
    defineInput();
    const cell = ([label, options]: [string, Options]) =>
      html`<div class="sb-stack sb:w-full sb:max-w-sm">
        <h3 class="sb-heading sb:text-sm sb:text-text-muted">${label}</h3>
        ${input(options)}
      </div>`;
    return html`<div class="sb-stack">
      <div class="sb-grid">${FIELDS.map(cell)}</div>
      <h3 class="sb-heading sb:text-sm sb:text-text-muted">Types, length, required</h3>
      <div class="sb-grid">${TYPES.map(cell)}</div>
      <h3 class="sb-heading sb:text-sm sb:text-text-muted">Sizes</h3>
      <div class="sb-grid">${SIZES.map(cell)}</div>
      <div class="sb-grid">
        <div class="sb-stack sb:w-full sb:max-w-sm">
          <h3 class="sb-heading sb:text-sm sb:text-text-muted">Password with a show/hide toggle</h3>
          ${passwordField()}
        </div>
        <div class="sb-stack sb:w-full sb:max-w-sm">
          <h3 class="sb-heading sb:text-sm sb:text-text-muted">Driven by a value</h3>
          ${drivenField()}
        </div>
        <div class="sb-stack sb:w-full sb:max-w-sm">
          <h3 class="sb-heading sb:text-sm sb:text-text-muted">Your own field</h3>
          <sb-input hint="We only write about your account.">
            <label>Contact <input type="email" name="own-email" autocomplete="email" /></label>
          </sb-input>
        </div>
      </div>
    </div>`;
  },
};
