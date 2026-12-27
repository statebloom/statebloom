import { defineSwitch, switchControl } from '@statebloom/ui/switch';
import { html, signal } from '@statebloom/view/view';
import { live } from '../live.js';
import { readout } from '../readout.js';
import type { GallerySection } from '../section.js';

export const section: GallerySection = {
  id: 'switch',
  title: 'Switch',
  group: 'Forms',
  module: '@statebloom/ui/switch',
  summary:
    'A form-associated on/off switch, rendered by the element or made from your own checkbox.',
  keys: [
    { keys: 'Space or Enter', action: 'Turn the focused switch on or off.' },
    { keys: 'Tab / Shift+Tab', action: 'Move to the next or previous switch.' },
  ],
  render: () => {
    defineSwitch(); // registers <sb-switch>
    const enabled = signal(true);
    return html`<div class="gallery-stack">
      <div class="gallery-stack">
        <h3 class="gallery-label">States</h3>
        <div class="gallery-row">
          ${switchControl({ label: 'Off' })} ${switchControl({ defaultChecked: true, label: 'On' })}
          ${switchControl({ disabled: true, label: 'Disabled, off' })}
          ${switchControl({ defaultChecked: true, disabled: true, label: 'Disabled, on' })}
        </div>
      </div>
      <div class="gallery-stack gallery-narrow">
        <h3 class="gallery-label">Current value</h3>
        ${live(() =>
          switchControl({
            checked: enabled(),
            label: 'Email notifications',
            name: 'notifications',
            onChange: (next) => enabled.set(next),
          })
        )}
        ${readout('Value', () => (enabled() ? 'on' : 'off'))}
      </div>
      <div class="gallery-stack">
        <h3 class="gallery-label">Hidden label (still the accessible name)</h3>
        ${switchControl({ hideLabel: true, label: 'Dark mode' })}
      </div>
      <div class="gallery-stack">
        <h3 class="gallery-label">Your own checkbox (Space turns it on or off)</h3>
        <sb-switch>
          <label><input type="checkbox" name="summary" checked /> Weekly summary</label>
        </sb-switch>
      </div>
    </div>`;
  },
};
