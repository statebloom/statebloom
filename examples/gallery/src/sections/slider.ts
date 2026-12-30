import { defineSlider, slider } from '@statebloom/ui/slider';
import { html, signal, type TemplateResult } from '@statebloom/view';
import { live } from '../live.js';
import { readout } from '../readout.js';
import type { GallerySection } from '../section.js';

interface SliderDemo {
  readonly extra?: Partial<Parameters<typeof slider>[0]>;
  readonly initial: number;
  readonly label: string;
  readonly max?: number;
  readonly min?: number;
  readonly step?: number;
  readonly unit: string;
}

/** A single-thumb slider with its current value shown below it. */
function demo(spec: SliderDemo): TemplateResult {
  const value = signal(spec.initial);
  return html`<div class="sb-stack sb:w-full sb:max-w-sm">
    ${live(() =>
      slider({
        ...spec.extra,
        label: spec.label,
        max: spec.max,
        min: spec.min,
        onInput: (next) => value.set(next as number),
        step: spec.step,
        value: value(),
      })
    )}
    ${readout('Value', () => `${value()}${spec.unit}`)}
  </div>`;
}

export const section: GallerySection = {
  id: 'slider',
  title: 'Slider',
  group: 'Forms',
  module: '@statebloom/ui/slider',
  summary:
    'A slider for one value or a range, rendered by the element or made from your own range input.',
  keys: [
    {
      keys: 'Arrow Right / Arrow Up',
      action: 'Increase the value by one step. Arrow Right decreases it in right-to-left.',
    },
    {
      keys: 'Arrow Left / Arrow Down',
      action: 'Decrease the value by one step. Arrow Left increases it in right-to-left.',
    },
    { keys: 'Shift+Arrow key', action: 'Change the value by the large step.' },
    { keys: 'Page Up / Page Down', action: 'Increase or decrease the value by the large step.' },
    {
      keys: 'Home / End',
      action: 'Set the minimum or the maximum; in a range, the limit of the focused thumb.',
    },
    { keys: 'Tab / Shift+Tab', action: 'Move to the next or previous thumb.' },
  ],
  render: () => {
    defineSlider(); // registers <sb-slider>
    const range = signal<readonly [number, number]>([20, 70]);
    return html`<div class="sb-stack">
      <div class="sb-stack">
        <h3 class="sb-heading sb:text-sm sb:text-text-muted">Default range, 0 to 100</h3>
        ${demo({ initial: 40, label: 'Volume', unit: '' })}
      </div>
      <div class="sb-stack">
        <h3 class="sb-heading sb:text-sm sb:text-text-muted">Min 10, max 50, step 5, with marks</h3>
        ${demo({
          extra: {
            marks: [
              { label: '10', value: 10 },
              { label: '30', value: 30 },
              { label: '50', value: 50 },
            ],
          },
          initial: 25,
          label: 'Page size',
          max: 50,
          min: 10,
          step: 5,
          unit: ' items',
        })}
      </div>
      <div class="sb-stack">
        <h3 class="sb-heading sb:text-sm sb:text-text-muted">Decimal step</h3>
        ${demo({ initial: 0.5, label: 'Opacity', max: 1, min: 0, step: 0.1, unit: '' })}
      </div>
      <div class="sb-stack">
        <h3 class="sb-heading sb:text-sm sb:text-text-muted">Disabled</h3>
        ${demo({
          extra: { disabled: true },
          initial: 60,
          label: 'Brightness (locked)',
          unit: '%',
        })}
      </div>
      <div class="sb-stack">
        <h3 class="sb-heading sb:text-sm sb:text-text-muted">Hidden label</h3>
        ${demo({ extra: { hideLabel: true }, initial: 30, label: 'Zoom', unit: '%' })}
      </div>
      <div class="sb-stack sb:w-full sb:max-w-sm">
        <h3 class="sb-heading sb:text-sm sb:text-text-muted">Your own range input</h3>
        <sb-slider>
          <label>Balance <input type="range" name="balance" min="-10" max="10" value="0" /></label>
        </sb-slider>
      </div>
      <div class="sb-stack sb:w-full sb:max-w-sm">
        <h3 class="sb-heading sb:text-sm sb:text-text-muted">Two thumbs</h3>
        ${live(() =>
          slider({
            label: 'Price range',
            mode: 'range',
            onInput: (next) => range.set(next as readonly [number, number]),
            value: range(),
          })
        )}
        ${readout('Range', () => `${range()[0]} to ${range()[1]}`)}
      </div>
    </div>`;
  },
};
