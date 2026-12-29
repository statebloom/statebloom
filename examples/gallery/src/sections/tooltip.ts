import { buttonClass } from '@statebloom/ui/button';
import { tooltipContentClass } from '@statebloom/ui/tooltip';
import { defineTooltip } from '@statebloom/view/overlays';
import { html, icon, type TemplateResult } from '@statebloom/view';
import type { GallerySection } from '../section.js';

type Placement = 'bottom' | 'left' | 'right' | 'top';

function iconTooltip(
  name: string,
  label: string,
  text: string,
  placement: Placement
): TemplateResult {
  return html`<sb-tooltip placement=${placement}>
    <button
      type="button"
      data-tooltip-trigger
      data-gallery-open="focus"
      aria-label=${label}
      class=${buttonClass({ size: 'sm', variant: 'outline' })}
    >
      ${icon(name, { size: 'sm' })}
    </button>
    <div data-tooltip-content class=${tooltipContentClass()}>${text}</div>
  </sb-tooltip>`;
}

export const section: GallerySection = {
  id: 'tooltip',
  title: 'Tooltip',
  group: 'Overlays',
  module: '@statebloom/ui/tooltip',
  summary:
    'A class string for the headless sb-tooltip: a short description that appears while its trigger is hovered or has keyboard focus.',
  keys: [
    {
      keys: 'Tab / Shift+Tab',
      action: 'Focus the trigger to show its tooltip; moving away hides it.',
    },
    { keys: 'Escape', action: 'Hide the tooltip and keep focus on the trigger.' },
  ],
  render: () => {
    defineTooltip(); // registers <sb-tooltip>
    // Each trigger opens its tooltip on hover and on keyboard focus; Escape closes it.
    return html`<div class="sb-stack">
      <h3 class="sb-heading sb:text-sm sb:text-text-muted">On a button: hover it or Tab to it</h3>
      <div class="sb-cluster">
        <sb-tooltip>
          <button
            type="button"
            data-tooltip-trigger
            data-gallery-open="focus"
            class=${buttonClass({ size: 'sm', variant: 'outline' })}
          >
            Save draft
          </button>
          <div data-tooltip-content class=${tooltipContentClass()}>Keyboard shortcut: Ctrl+S</div>
        </sb-tooltip>
      </div>
      <h3 class="sb-heading sb:text-sm sb:text-text-muted">
        On icon-only buttons, placed top, right, bottom and left
      </h3>
      <div class="sb-cluster">
        ${iconTooltip('Download', 'Download report', 'Downloads a CSV file', 'top')}
        ${iconTooltip('Plus', 'Add item', 'Adds an item at the end of the list', 'right')}
        ${iconTooltip('Calendar', 'Choose a date', 'Opens the calendar', 'bottom')}
        ${iconTooltip('User', 'Account', 'Signed in as ada@example.com', 'left')}
      </div>
    </div>`;
  },
};
