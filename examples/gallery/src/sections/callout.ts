import { button } from '@statebloom/ui/button';
import { callout, type CalloutTone, defineCallout } from '@statebloom/ui/callout';
import { html } from '@statebloom/view';
import type { GallerySection } from '../section.js';

const TONES: ReadonlyArray<[CalloutTone, string, string]> = [
  ['neutral', 'Drafts are private', 'Only you can see a draft until you publish it.'],
  ['info', 'A new version is ready', 'Reload the page to use it.'],
  ['success', 'Invitation sent', 'They have seven days to accept.'],
  ['warning', 'Your trial ends in 3 days', 'Add a payment method to keep your projects.'],
  ['destructive', 'This project is archived', 'Nothing in it can be changed.'],
];

export const section: GallerySection = {
  id: 'callout',
  title: 'Callout',
  group: 'Feedback',
  module: '@statebloom/ui/callout',
  summary:
    'A message that stays in the page, in five tones, with an optional action and a close button. It is silent unless it is asked to announce.',
  keys: [
    { keys: 'Tab / Shift+Tab', action: 'Move to the next or previous action or close button.' },
    {
      keys: 'Enter or Space',
      action: 'On the close button, close the callout. Focus goes on to the next control.',
    },
  ],
  render: () => {
    defineCallout(); // registers <sb-callout>
    return html`<div class="sb-stack">
      <div class="sb-stack">
        <h3 class="sb-heading sb:text-sm sb:text-text-muted">Tones</h3>
        ${TONES.map(([tone, heading, description]) => callout({ description, heading, tone }))}
      </div>
      <div class="sb-stack">
        <h3 class="sb-heading sb:text-sm sb:text-text-muted">
          With a heading, two actions and a close button
        </h3>
        ${callout({
          action: html`${button({ size: 'sm' }, 'Update payment')}
          ${button({ size: 'sm', variant: 'outline' }, 'Remind me later')}`,
          description: 'The last payment did not go through.',
          dismissible: true,
          heading: 'Payment needed',
          headingLevel: 4,
          tone: 'warning',
        })}
      </div>
      <div class="sb-stack">
        <h3 class="sb-heading sb:text-sm sb:text-text-muted">As an element</h3>
        <sb-callout
          description="Your changes are kept on this device."
          dismissible
          heading="You are offline"
          tone="info"
        ></sb-callout>
      </div>
    </div>`;
  },
};
