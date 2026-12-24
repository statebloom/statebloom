import { button } from '@statebloom/ui/button';
import { defineCheckbox, type CheckboxConfiguration } from '@statebloom/ui/checkbox';
import { html, signal, type TemplateResult } from '@statebloom/view/view';
import { live } from '../live.js';
import { readout } from '../readout.js';
import type { GallerySection } from '../section.js';

type Mark = 'checked' | 'indeterminate' | 'unchecked';

/** A checkbox that keeps its own state; `mark` is the state it starts in. */
function stateful(
  label: string,
  mark: Mark,
  extra: Partial<CheckboxConfiguration> = {}
): HTMLElement {
  const state = signal<Mark>(mark);
  return live(
    () =>
      html`<sb-checkbox
        .configuration=${
          {
            ...extra,
            checked: state() === 'checked',
            indeterminate: state() === 'indeterminate',
            label,
            onChange: (checked: boolean) => state.set(checked ? 'checked' : 'unchecked'),
          } satisfies CheckboxConfiguration
        }
      ></sb-checkbox>`
  );
}

function acceptTerms(): TemplateResult {
  const accepted = signal(false);
  const submitted = signal(false);
  const missing = (): boolean => submitted() && !accepted();
  return html`<div class="gallery-stack gallery-narrow">
    ${live(
      () =>
        html`<sb-checkbox
          .configuration=${
            {
              checked: accepted(),
              errorMessage: 'Accept the terms to continue.',
              invalid: missing(),
              label: 'I accept the terms',
              name: 'terms',
              onChange: (checked: boolean) => accepted.set(checked),
              required: true,
            } satisfies CheckboxConfiguration
          }
        ></sb-checkbox>`
    )}
    <div>${button({ on: { click: () => submitted.set(true) } }, 'Continue')}</div>
  </div>`;
}

export const section: GallerySection = {
  id: 'checkbox',
  title: 'Checkbox',
  group: 'Forms',
  module: '@statebloom/ui/checkbox',
  summary:
    'A form-associated checkbox with a required label, a mixed state and an optional card look.',
  keys: [
    { keys: 'Tab / Shift+Tab', action: 'Move to the next or previous checkbox.' },
    { keys: 'Space', action: 'Toggle the focused checkbox; a mixed one becomes checked.' },
    { keys: 'Enter', action: 'Submit the form the checkbox belongs to, without toggling it.' },
  ],
  render: () => {
    defineCheckbox(); // registers <sb-checkbox>
    const value = signal<Mark>('unchecked');
    return html`<div class="gallery-stack">
      <div class="gallery-stack">
        <h3 class="gallery-label">States</h3>
        <div class="gallery-row">
          ${stateful('Unchecked', 'unchecked')} ${stateful('Checked', 'checked')}
          ${stateful('Indeterminate', 'indeterminate')}
        </div>
        <div class="gallery-row">
          ${stateful('Disabled', 'unchecked', { disabled: true })}
          ${stateful('Disabled, checked', 'checked', { disabled: true })}
          ${stateful('Disabled, indeterminate', 'indeterminate', { disabled: true })}
        </div>
      </div>
      <div class="gallery-stack gallery-narrow">
        <h3 class="gallery-label">Current state</h3>
        ${live(
          () =>
            html`<sb-checkbox
              .configuration=${
                {
                  checked: value() === 'checked',
                  indeterminate: value() === 'indeterminate',
                  label: 'Include archived projects',
                  name: 'archived',
                  onChange: (checked: boolean) => value.set(checked ? 'checked' : 'unchecked'),
                } satisfies CheckboxConfiguration
              }
            ></sb-checkbox>`
        )}
        ${readout('State', () => value())}
        <div>
          ${button(
            { on: { click: () => value.set('indeterminate') }, variant: 'outline' },
            'Set to mixed'
          )}
        </div>
      </div>
      <div class="gallery-stack">
        <h3 class="gallery-label">Required, with an error message</h3>
        ${acceptTerms()}
      </div>
      <div class="gallery-stack">
        <h3 class="gallery-label">Hidden label (still the accessible name)</h3>
        ${stateful('Select row 3', 'unchecked', { hideLabel: true })}
      </div>
      <div class="gallery-stack">
        <h3 class="gallery-label">Card layout</h3>
        <div class="gallery-grid">
          ${stateful('Email me product updates', 'checked', { layout: 'card' })}
          ${stateful('Share usage data', 'unchecked', { layout: 'card' })}
          ${stateful('Managed by an administrator', 'unchecked', {
            disabled: true,
            layout: 'card',
          })}
        </div>
      </div>
    </div>`;
  },
};
