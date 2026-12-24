import { button } from '@statebloom/ui/button';
import { defineSyncStatus, syncStatus } from '@statebloom/ui/sync-status';
import { html, signal, type Signal } from '@statebloom/view/view';
import { live } from '../live.js';
import type { GallerySection } from '../section.js';

// One interactive line rather than one line per state: a line that opens offline or retrying is
// announced, and a gallery that announced four states on load would mislead a screen reader user.
export const section: GallerySection = {
  id: 'sync-status',
  title: 'Sync status',
  group: 'Feedback',
  module: '@statebloom/ui/sync-status',
  summary:
    'One line saying whether local changes reached the server: empty when saved, otherwise saving, offline, retrying or not sent.',
  render: () => {
    defineSyncStatus(); // registers <sb-sync-status>
    const offline = signal(false);
    const pending = signal(0);
    const retrying = signal(0);
    const unanswered = signal(0);
    // A retried or unsent write is also a pending one, so switching one on makes a change first.
    const toggle = (count: Signal<number>): void => {
      if (pending() === 0) pending.set(1);
      count.set(count() === 0 ? 1 : 0);
    };
    const pressed = (label: string, on: () => boolean, click: () => void): HTMLElement =>
      live(() =>
        button({ attrs: { 'aria-pressed': on() }, on: { click }, variant: 'outline' }, label)
      );
    return html`<div class="gallery-stack">
      ${live(() =>
        syncStatus({
          online: !offline(),
          pending: pending(),
          retrying: retrying(),
          unanswered: unanswered(),
        })
      )}
      <div class="gallery-row">
        ${button({ on: { click: () => pending.set(pending() + 1) }, variant: 'outline' }, 'Make a change')}
        ${pressed(
          'Offline',
          () => offline(),
          () => offline.set(!offline())
        )}
        ${pressed(
          'Retrying',
          () => retrying() > 0,
          () => toggle(retrying)
        )}
        ${pressed(
          'Not sent',
          () => unanswered() > 0,
          () => toggle(unanswered)
        )}
        ${button(
          {
            on: {
              click: () => {
                pending.set(0);
                retrying.set(0);
                unanswered.set(0);
              },
            },
            variant: 'ghost',
          },
          'Server saves all'
        )}
      </div>
      <div class="gallery-stack">
        <h3 class="gallery-label">As an element</h3>
        ${live(
          () =>
            html`<sb-sync-status
              .configuration=${{
                online: !offline(),
                pending: pending(),
                retrying: retrying(),
                unanswered: unanswered(),
              }}
            ></sb-sync-status>`
        )}
      </div>
    </div>`;
  },
};
