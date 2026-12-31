import { button, type ButtonAttributes } from '@statebloom/ui/button';
import { defineToaster, toast } from '@statebloom/view/overlays';
import { html, signal } from '@statebloom/view';
import { readout } from '../readout.js';
import type { GallerySection } from '../section.js';

// `data-gallery-close` names the button inside the toast that the browser check clicks to close it,
// because a toast does not close on Escape.
const opens = (close: string): ButtonAttributes => ({
  'data-gallery-open': '',
  'data-gallery-close': close,
});

// The toasts the browser check opens stay 20 seconds: far longer than the check takes to scan and
// close one, so a slow machine cannot lose a toast to its timer before the check clicks its button.
const CHECKED_DURATION_MS = 20_000;

export const section: GallerySection = {
  id: 'toast',
  title: 'Toast',
  group: 'Feedback',
  module: '@statebloom/view/overlays',
  summary:
    'A short notice raised with toast.success(), toast.error() or toast.critical() and shown by sb-toaster, which renders and styles each toast with its dismiss button.',
  keys: [
    {
      keys: 'F6',
      action: 'Move focus to the newest toast; press it again to return to where focus was.',
    },
    { keys: 'Escape (in the toast stack)', action: 'Return focus to where it was.' },
    { keys: 'Tab / Shift+Tab', action: 'Move between the buttons of a toast.' },
    {
      keys: 'Enter or Space (on a button)',
      action: 'Dismiss the toast or run its action; focus moves to the next toast, then back.',
    },
  ],
  render: () => {
    defineToaster(); // registers <sb-toaster>
    const last = signal('none');
    // One <sb-toaster> shows every toast the page raises; its stack is fixed to the top inline end.
    return html`<div class="sb-stack">
      <h3 class="sb-heading sb:text-sm sb:text-text-muted">Tones, shown for 20 seconds</h3>
      <div class="sb-cluster">
        ${button(
          {
            variant: 'outline',
            attrs: opens('Dismiss'),
            onClick: () => toast.success('Changes saved.', { duration: CHECKED_DURATION_MS }),
          },
          'Show success'
        )}
        ${button(
          {
            variant: 'outline',
            attrs: opens('Dismiss'),
            onClick: () =>
              toast.error('Could not save changes. Try again.', {
                duration: CHECKED_DURATION_MS,
              }),
          },
          'Show error'
        )}
      </div>
      <h3 class="sb-heading sb:text-sm sb:text-text-muted">With an action</h3>
      <div class="sb-cluster">
        ${button(
          {
            variant: 'outline',
            attrs: opens('Undo'),
            onClick: () =>
              toast.success('Message archived.', {
                action: { label: 'Undo', onClick: () => last.set('Undo') },
                duration: CHECKED_DURATION_MS,
              }),
          },
          'Archive message'
        )}
      </div>
      <h3 class="sb-heading sb:text-sm sb:text-text-muted">Persistent until dismissed</h3>
      <div class="sb-cluster">
        ${button(
          {
            variant: 'outline',
            attrs: opens('Dismiss'),
            onClick: () => toast.critical('Sync stopped. Your changes are kept on this device.'),
          },
          'Show persistent error'
        )}
      </div>
      <h3 class="sb-heading sb:text-sm sb:text-text-muted">
        Default duration: dismissed after five seconds
      </h3>
      <div class="sb-cluster">
        ${
          // Not a check target (no `data-gallery-open`): this toast closes itself on its default
          // timer, and "Show success" above checks the same toast.
          button({ variant: 'outline', onClick: () => toast.success('Note saved.') }, 'Save note')
        }
      </div>
      ${readout('Last action', () => last())}
      <sb-toaster></sb-toaster>
    </div>`;
  },
};
