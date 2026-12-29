import { segmentedControlClass, segmentedItemClass } from '@statebloom/ui/segmented-control';
import { html, signal } from '@statebloom/view';
import { defineToggleGroup, type ToggleGroupElement } from '@statebloom/view/primitives';
import { readout } from '../readout.js';
import type { GallerySection } from '../section.js';

export const section: GallerySection = {
  id: 'segmented-control',
  title: 'Segmented control',
  group: 'Selection',
  module: '@statebloom/ui/segmented-control',
  summary:
    'Class strings that style the headless toggle group as one strip of segments; the module adds no behavior.',
  keys: [
    {
      keys: 'Arrow Right / Arrow Left',
      action: 'Move focus to the next or previous segment, wrapping. Swapped in right-to-left.',
    },
    { keys: 'Home / End', action: 'Move focus to the first or last segment.' },
    {
      keys: 'Enter or Space',
      action: 'Press the focused segment; in a single-choice strip this selects it.',
    },
    {
      keys: 'Tab / Shift+Tab',
      action:
        'Move into the strip on the pressed segment, and out of it; the strip is one tab stop.',
    },
  ],
  render: () => {
    defineToggleGroup(); // registers <sb-toggle-group> and <sb-toggle>
    const range = signal('week');
    const layout = signal<readonly string[]>(['bold']);
    return html`<div class="sb-stack">
      <div class="sb-stack">
        <h3 class="sb-heading sb:text-sm sb:text-text-muted">
          Single, with a disabled segment (pressing the pressed one clears it)
        </h3>
        <sb-toggle-group
          aria-label="Time range"
          class=${segmentedControlClass()}
          type="single"
          value="week"
          @change=${(event: Event) => range.set((event.currentTarget as ToggleGroupElement).value)}
        >
          <sb-toggle class=${segmentedItemClass()} value="day">Day</sb-toggle>
          <sb-toggle class=${segmentedItemClass()} value="week">Week</sb-toggle>
          <sb-toggle class=${segmentedItemClass()} value="month">Month</sb-toggle>
          <sb-toggle class=${segmentedItemClass()} value="year" disabled>Year</sb-toggle>
        </sb-toggle-group>
        ${readout('Current value', () => range() || '(none)')}
      </div>
      <div class="sb-stack">
        <h3 class="sb-heading sb:text-sm sb:text-text-muted">Multiple</h3>
        <sb-toggle-group
          aria-label="Text style"
          class=${segmentedControlClass()}
          type="multiple"
          value="bold"
          @change=${(event: Event) => layout.set((event.currentTarget as ToggleGroupElement).values)}
        >
          <sb-toggle class=${segmentedItemClass()} value="bold">Bold</sb-toggle>
          <sb-toggle class=${segmentedItemClass()} value="italic">Italic</sb-toggle>
          <sb-toggle class=${segmentedItemClass()} value="underline">Underline</sb-toggle>
        </sb-toggle-group>
        ${readout('Pressed', () => (layout().length > 0 ? layout().join(', ') : '(none)'))}
      </div>
      <div class="sb-stack">
        <h3 class="sb-heading sb:text-sm sb:text-text-muted">Disabled group</h3>
        <sb-toggle-group
          aria-label="View"
          class=${segmentedControlClass()}
          disabled
          type="single"
          value="list"
        >
          <sb-toggle class=${segmentedItemClass()} value="list">List</sb-toggle>
          <sb-toggle class=${segmentedItemClass()} value="grid">Grid</sb-toggle>
        </sb-toggle-group>
      </div>
    </div>`;
  },
};
