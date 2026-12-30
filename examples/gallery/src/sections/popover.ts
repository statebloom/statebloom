import { button } from '@statebloom/ui/button';
import { popoverContentClass, popoverTriggerClass } from '@statebloom/ui/popover';
import { definePopover } from '@statebloom/view/overlays';
import { html, signal, type TemplateResult } from '@statebloom/view';
import { readout } from '../readout.js';
import type { GallerySection } from '../section.js';

type Placement = 'bottom' | 'bottom-end' | 'bottom-start';

/**
 * Closes the popover that holds `event`'s target. The element has no close method, so a close
 * button clicks the trigger, which toggles it, and puts focus back there.
 */
function closeFrom(event: Event): void {
  const trigger = (event.currentTarget as HTMLElement)
    .closest('sb-popover')
    ?.querySelector<HTMLElement>('[data-popover-trigger]');
  trigger?.click();
  trigger?.focus();
}

function placed(placement: Placement, label: string, text: string): TemplateResult {
  const titleId = `popover-${placement}-title`;
  return html`<sb-popover placement=${placement}>
    <button type="button" data-popover-trigger data-gallery-open class=${popoverTriggerClass()}>
      ${label}
    </button>
    <div
      data-popover-content
      role="dialog"
      aria-labelledby=${titleId}
      class=${popoverContentClass()}
    >
      <div id=${titleId} class="sb:font-medium">${label}</div>
      <div class="sb:text-text-muted">${text}</div>
    </div>
  </sb-popover>`;
}

export const section: GallerySection = {
  id: 'popover',
  title: 'Popover',
  group: 'Overlays',
  module: '@statebloom/ui/popover',
  summary:
    'Class strings for the headless sb-popover: a button that opens a non-modal panel next to it, closed by Escape, a press outside or a control inside.',
  keys: [
    {
      keys: 'Enter or Space',
      action: 'Open the popover from its button; focus moves to its first control.',
    },
    { keys: 'Escape', action: 'Close the popover and return focus to its button.' },
    { keys: 'Tab', action: 'Move through the popover; leaving it closes it.' },
  ],
  render: () => {
    definePopover(); // registers <sb-popover>
    const last = signal('none');
    return html`<div class="sb-stack">
      <h3 class="sb-heading sb:text-sm sb:text-text-muted">With controls and a close button</h3>
      <div class="sb-cluster">
        <sb-popover placement="bottom-start">
          <button
            type="button"
            data-popover-trigger
            data-gallery-open
            class=${popoverTriggerClass()}
          >
            Share
          </button>
          <div
            data-popover-content
            role="dialog"
            aria-labelledby="popover-share-title"
            class=${popoverContentClass()}
          >
            <div class="sb-stack">
              <div>
                <div id="popover-share-title" class="sb:font-medium">Share this document</div>
                <div class="sb:text-text-muted">Anyone with the link can view it.</div>
              </div>
              <div class="sb-cluster">
                ${button({ size: 'sm', onClick: () => last.set('Copy link') }, 'Copy link')}
                ${button({ size: 'sm', variant: 'outline', onClick: closeFrom }, 'Done')}
              </div>
            </div>
          </div>
        </sb-popover>
        ${readout('Last action', () => last())}
      </div>
      <h3 class="sb-heading sb:text-sm sb:text-text-muted">
        Placed at the start, middle or end of the trigger
      </h3>
      <div class="sb-cluster">
        ${placed('bottom-start', 'Due date', 'Tasks without a due date are listed last.')}
        ${placed('bottom', 'Assignee', 'Only members of this project can be assigned.')}
        ${placed('bottom-end', 'Status', 'Closed tasks stay visible for 30 days.')}
      </div>
    </div>`;
  },
};
