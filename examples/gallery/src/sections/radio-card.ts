import { html, signal } from '@statebloom/view';
import { defineRadioGroup, type RadioGroupElement } from '@statebloom/view/primitives';
import { radioCardClass, radioGroupCardClass } from '@statebloom/ui/radio-card';
import { readout } from '../readout.js';
import type { GallerySection } from '../section.js';

export const section: GallerySection = {
  id: 'radio-card',
  title: 'Radio card',
  group: 'Selection',
  module: '@statebloom/ui/radio-card',
  summary:
    'Class strings that turn the headless radio group into a grid of selectable cards; the module adds no behavior. Also around the radios the page wrote.',
  keys: [
    {
      keys: 'Arrow Down / Arrow Right',
      action: 'Select the next card and move to it. Arrow Right is swapped in right-to-left.',
    },
    {
      keys: 'Arrow Up / Arrow Left',
      action: 'Select the previous card and move to it. Arrow Left is swapped in right-to-left.',
    },
    { keys: 'Space', action: 'Select the focused card.' },
    {
      keys: 'Tab / Shift+Tab',
      action: 'Move into the group on the selected card, and out of it; the group is one tab stop.',
    },
  ],
  render: () => {
    defineRadioGroup(); // registers <sb-radio-group> and <sb-radio>
    const conflict = signal('ask');
    const plan = signal('monthly');
    const whole = signal('');
    return html`<div class="sb-stack">
      <div class="sb-stack">
        <h3 class="sb-heading sb:text-sm sb:text-text-muted">Cards with a disabled option</h3>
        <sb-radio-group
          aria-label="Sync conflict"
          class=${radioGroupCardClass()}
          name="conflict"
          value="ask"
          @change=${(event: Event) => conflict.set((event.currentTarget as RadioGroupElement).value)}
        >
          <sb-radio class=${radioCardClass()} value="server">Server wins</sb-radio>
          <sb-radio class=${radioCardClass()} value="ask">Ask me</sb-radio>
          <sb-radio class=${radioCardClass()} value="local">Keep my local copy</sb-radio>
          <sb-radio class=${radioCardClass()} value="merge" disabled>Merge fields</sb-radio>
        </sb-radio-group>
        ${readout('Current value', () => conflict())}
      </div>
      <div class="sb-stack">
        <h3 class="sb-heading sb:text-sm sb:text-text-muted">Nothing selected</h3>
        <sb-radio-group
          aria-label="Delivery"
          class=${radioGroupCardClass()}
          name="delivery"
          @change=${(event: Event) => whole.set((event.currentTarget as RadioGroupElement).value)}
        >
          <sb-radio class=${radioCardClass()} value="standard">Standard delivery</sb-radio>
          <sb-radio class=${radioCardClass()} value="express">Express delivery</sb-radio>
        </sb-radio-group>
        ${readout('Current value', () => whole() || '(none)')}
      </div>
      <div class="sb-stack">
        <h3 class="sb-heading sb:text-sm sb:text-text-muted">Disabled group</h3>
        <sb-radio-group
          aria-label="Billing cycle"
          class=${radioGroupCardClass()}
          disabled
          value="yearly"
        >
          <sb-radio class=${radioCardClass()} value="monthly">Monthly</sb-radio>
          <sb-radio class=${radioCardClass()} value="yearly">Yearly</sb-radio>
        </sb-radio-group>
      </div>
      <div class="sb-stack">
        <h3 class="sb-heading sb:text-sm sb:text-text-muted">Written radios</h3>
        <sb-radio-group
          aria-label="Plan"
          class=${radioGroupCardClass()}
          @change=${(event: Event) => plan.set((event.currentTarget as RadioGroupElement).value)}
        >
          <sb-radio class=${radioCardClass()}
            ><label
              ><input type="radio" name="plan" value="monthly" checked /> Monthly</label
            ></sb-radio
          >
          <sb-radio class=${radioCardClass()}
            ><label><input type="radio" name="plan" value="quarterly" /> Quarterly</label></sb-radio
          >
          <sb-radio class=${radioCardClass()}
            ><label
              ><input type="radio" name="plan" value="lifetime" disabled /> Lifetime</label
            ></sb-radio
          >
        </sb-radio-group>
        ${readout('Current value', () => plan())}
      </div>
    </div>`;
  },
};
