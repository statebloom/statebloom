import {
  resizableClass,
  resizableGutterClass,
  resizableHandleClass,
  resizablePaneClass,
  resizableStepClass,
} from '@statebloom/ui/resizable';
import { html, signal, type TemplateResult } from '@statebloom/view';
import { defineResizable, type ResizableElement } from '@statebloom/view/primitives';
import { live } from '../live.js';
import type { GallerySection } from '../section.js';

interface Split {
  /** Names the separator (the element copies the host's `aria-label` to the handle). */
  readonly label: string;
  readonly max: number;
  readonly min: number;
  readonly orientation: 'horizontal' | 'vertical';
  /** Accessible names of the primary and secondary pane, each a Tab stop while it scrolls. */
  readonly panes: readonly [string, string];
  readonly primary: TemplateResult;
  /** The visible name of the primary pane's size, before the percentage. */
  readonly readout: string;
  readonly secondary: TemplateResult;
  /** Accessible names of the decrease and increase step buttons. */
  readonly steps: readonly [string, string];
  readonly value: number;
}

/** One `<sb-resizable>` with consumer-authored step buttons in a gutter, and its current value. */
function split(options: Split): TemplateResult {
  const value = signal(options.value);
  const onInput = (event: Event): void => {
    // Input inside a pane bubbles through the tag too.
    if (event.target === event.currentTarget) value.set((event.target as ResizableElement).value);
  };
  return html`<div class="sb-stack">
    <sb-resizable
      class=${resizableClass()}
      aria-label=${options.label}
      orientation=${options.orientation}
      value=${options.value}
      min=${options.min}
      max=${options.max}
      step="5"
      @input=${onInput}
    >
      <div
        data-resizable-pane
        role="group"
        aria-label=${options.panes[0]}
        class=${resizablePaneClass()}
      >
        ${options.primary}
      </div>
      <div data-resizable-gutter class=${resizableGutterClass()}>
        <div data-resizable-handle class=${resizableHandleClass()}></div>
        <button
          type="button"
          data-resizable-step="decrease"
          aria-label=${options.steps[0]}
          class=${resizableStepClass()}
        >
          −
        </button>
        <button
          type="button"
          data-resizable-step="increase"
          aria-label=${options.steps[1]}
          class=${resizableStepClass()}
        >
          +
        </button>
      </div>
      <div
        data-resizable-pane
        role="group"
        aria-label=${options.panes[1]}
        class=${resizablePaneClass()}
      >
        ${options.secondary}
      </div>
    </sb-resizable>
    ${live(() => html`<p>${options.readout}: ${value()}%</p>`)}
  </div>`;
}

export const section: GallerySection = {
  id: 'resizable',
  title: 'Resizable',
  group: 'Layout',
  module: '@statebloom/ui/resizable',
  summary:
    'Class strings for the headless sb-resizable split pane: two panes with a draggable, keyboard-operable separator and step buttons.',
  keys: [
    {
      keys: 'Arrow Right / Arrow Left',
      action:
        'On a vertical separator, grow or shrink the first pane by one step. Swapped in right-to-left.',
    },
    {
      keys: 'Arrow Down / Arrow Up',
      action: 'On a horizontal separator, grow or shrink the first pane by one step.',
    },
    { keys: 'Home / End', action: 'Set the first pane to its smallest or largest size.' },
    {
      keys: 'Enter',
      action: 'Collapse the first pane to its smallest size; press it again to restore the size.',
    },
    {
      keys: 'Tab / Shift+Tab',
      action:
        'Move between the separator, its step buttons and any pane whose content does not fit, which the arrow keys then scroll.',
    },
  ],
  render: () => {
    // Registers <sb-resizable>.
    defineResizable();
    return html`<div class="sb-stack">
      <h3 class="sb-heading text-sm text-text-muted">Side by side (vertical separator)</h3>
      ${split({
        label: 'Folders and messages',
        panes: ['Folders', 'Message'],
        orientation: 'vertical',
        value: 30,
        min: 20,
        max: 70,
        readout: 'Folders',
        steps: ['Narrow the folders', 'Widen the folders'],
        primary: html`<strong>Folders</strong>
          <div>Inbox</div>
          <div>Sent</div>
          <div>Archive</div>`,
        secondary: html`<strong>Weekly report</strong>
          <div>
            Priya Nair shared the weekly report. Twelve tasks are open and three are due this week.
          </div>`,
      })}
      <h3 class="sb-heading text-sm text-text-muted">Stacked (horizontal separator)</h3>
      ${split({
        label: 'Editor and preview',
        panes: ['Editor', 'Preview'],
        orientation: 'horizontal',
        value: 50,
        min: 25,
        max: 75,
        readout: 'Editor',
        steps: ['Shorten the editor', 'Lengthen the editor'],
        primary: html`<strong>Editor</strong>
          <div>Release notes, draft 3</div>`,
        secondary: html`<strong>Preview</strong>
          <div>The preview updates as you type.</div>`,
      })}
    </div>`;
  },
};
