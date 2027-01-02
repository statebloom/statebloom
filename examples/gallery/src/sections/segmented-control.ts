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
    'Class strings that style the headless toggle group as one strip of segments; the module adds no behavior. Also around the checkboxes or radios the page wrote.',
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
    {
      keys: 'Tab and Space (on written checkboxes)',
      action: 'Move to the next checkbox; check or clear it. Each is a tab stop.',
    },
    {
      keys: 'Arrow keys (on written radios)',
      action: 'Choose the next or previous radio, wrapping. The strip is one tab stop.',
    },
  ],
  render: () => {
    defineToggleGroup(); // registers <sb-toggle-group> and <sb-toggle>
    const channels = signal<readonly string[]>(['email']);
    const density = signal('comfortable');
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
          multiple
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
        <sb-toggle-group aria-label="View" class=${segmentedControlClass()} disabled value="list">
          <sb-toggle class=${segmentedItemClass()} value="list">List</sb-toggle>
          <sb-toggle class=${segmentedItemClass()} value="grid">Grid</sb-toggle>
        </sb-toggle-group>
      </div>
      <div class="sb-stack">
        <h3 class="sb-heading sb:text-sm sb:text-text-muted">Written checkboxes</h3>
        <sb-toggle-group
          aria-label="Channels"
          class=${segmentedControlClass()}
          @change=${(event: Event) =>
            channels.set((event.currentTarget as ToggleGroupElement).values)}
        >
          <sb-toggle class=${segmentedItemClass()}
            ><label
              ><input type="checkbox" name="channels" value="email" checked /> Email</label
            ></sb-toggle
          >
          <sb-toggle class=${segmentedItemClass()}
            ><label><input type="checkbox" name="channels" value="chat" /> Chat</label></sb-toggle
          >
          <sb-toggle class=${segmentedItemClass()}
            ><label
              ><input type="checkbox" name="channels" value="phone" disabled /> Phone</label
            ></sb-toggle
          >
        </sb-toggle-group>
        ${readout('Chosen', () => channels().join(', ') || '(none)')}
      </div>
      <div class="sb-stack">
        <h3 class="sb-heading sb:text-sm sb:text-text-muted">Written radios</h3>
        <sb-toggle-group
          aria-label="Density"
          class=${segmentedControlClass()}
          @change=${(event: Event) => density.set((event.currentTarget as ToggleGroupElement).value)}
        >
          <sb-toggle class=${segmentedItemClass()}
            ><label
              ><input type="radio" name="density" value="comfortable" checked /> Comfortable</label
            ></sb-toggle
          >
          <sb-toggle class=${segmentedItemClass()}
            ><label><input type="radio" name="density" value="compact" /> Compact</label></sb-toggle
          >
        </sb-toggle-group>
        ${readout('Current value', () => density())}
      </div>
    </div>`;
  },
};
