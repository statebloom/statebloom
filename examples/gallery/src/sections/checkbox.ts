import { button } from '@statebloom/ui/button';
import { checkbox, defineCheckbox } from '@statebloom/ui/checkbox';
import { html, signal, type TemplateResult } from '@statebloom/view';
import { live } from '../live.js';
import { readout } from '../readout.js';
import type { GallerySection } from '../section.js';

type Mark = 'checked' | 'indeterminate' | 'unchecked';

/** A checkbox that keeps its own state; `mark` is the state it starts in. */
function stateful(
  label: string,
  mark: Mark,
  extra: Partial<Parameters<typeof checkbox>[0]> = {}
): HTMLElement {
  const state = signal<Mark>(mark);
  return live(() =>
    checkbox({
      ...extra,
      checked: state() === 'checked',
      indeterminate: state() === 'indeterminate',
      label,
      onChange: (checked) => state.set(checked ? 'checked' : 'unchecked'),
    })
  );
}

function acceptTerms(): TemplateResult {
  const accepted = signal(false);
  const submitted = signal(false);
  const missing = (): boolean => submitted() && !accepted();
  return html`<div class="sb-stack sb:w-full sb:max-w-sm">
    ${live(() =>
      checkbox({
        checked: accepted(),
        errorMessage: 'Accept the terms to continue.',
        invalid: missing(),
        label: 'I accept the terms',
        name: 'terms',
        onChange: (checked) => accepted.set(checked),
        required: true,
      })
    )}
    <div>${button({ onClick: () => submitted.set(true) }, 'Continue')}</div>
  </div>`;
}

export const section: GallerySection = {
  id: 'checkbox',
  title: 'Checkbox',
  group: 'Forms',
  module: '@statebloom/ui/checkbox',
  summary:
    'A checkbox with a mixed state and an optional card look, rendered by the element or made from your own checkbox.',
  keys: [
    { keys: 'Tab / Shift+Tab', action: 'Move to the next or previous checkbox.' },
    { keys: 'Space', action: 'Toggle the focused checkbox; a mixed one becomes checked.' },
    { keys: 'Enter', action: 'Submit the form the checkbox belongs to, without toggling it.' },
  ],
  render: () => {
    defineCheckbox(); // registers <sb-checkbox>
    const value = signal<Mark>('unchecked');
    return html`<div class="sb-stack">
      <div class="sb-stack">
        <h3 class="sb-heading sb:text-sm sb:text-text-muted">States</h3>
        <div class="sb-cluster">
          ${stateful('Unchecked', 'unchecked')} ${stateful('Checked', 'checked')}
          ${stateful('Indeterminate', 'indeterminate')}
        </div>
        <div class="sb-cluster">
          ${stateful('Disabled', 'unchecked', { disabled: true })}
          ${stateful('Disabled, checked', 'checked', { disabled: true })}
          ${stateful('Disabled, indeterminate', 'indeterminate', { disabled: true })}
        </div>
      </div>
      <div class="sb-stack sb:w-full sb:max-w-sm">
        <h3 class="sb-heading sb:text-sm sb:text-text-muted">Current state</h3>
        ${live(() =>
          checkbox({
            checked: value() === 'checked',
            indeterminate: value() === 'indeterminate',
            label: 'Include archived projects',
            name: 'archived',
            onChange: (checked) => value.set(checked ? 'checked' : 'unchecked'),
          })
        )}
        ${readout('State', () => value())}
        <div>
          ${button(
            { onClick: () => value.set('indeterminate'), variant: 'outline' },
            'Set to mixed'
          )}
        </div>
      </div>
      <div class="sb-stack">
        <h3 class="sb-heading sb:text-sm sb:text-text-muted">Required, with an error message</h3>
        ${acceptTerms()}
      </div>
      <div class="sb-stack">
        <h3 class="sb-heading sb:text-sm sb:text-text-muted">
          Hidden label (still the accessible name)
        </h3>
        ${stateful('Select row 3', 'unchecked', { hideLabel: true })}
      </div>
      <div class="sb-stack">
        <h3 class="sb-heading sb:text-sm sb:text-text-muted">Your own checkbox</h3>
        <sb-checkbox>
          <label><input type="checkbox" name="updates" checked /> Send me updates</label>
        </sb-checkbox>
      </div>
      <div class="sb-stack">
        <h3 class="sb-heading sb:text-sm sb:text-text-muted">Card layout</h3>
        <div class="sb-grid">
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
