import { defineErrorState, errorState } from '@statebloom/ui/errorState';
import { html, signal } from '@statebloom/view/view';
import { live } from '../live.js';
import { readout } from '../readout.js';
import type { GallerySection } from '../section.js';

/** `<sb-error-state>` driven by its event: Retry stays pending until the retry is over. */
function elementDemo() {
  const action = signal('none yet');
  const element = document.createElement('sb-error-state');
  const show = (pending: boolean): void => {
    element.configuration = {
      action: { label: 'Retry', pending },
      layout: 'banner',
      message: 'The project list could not be loaded.',
      secondaryAction: { label: 'Go back' },
    };
  };
  element.addEventListener('error-state-action', (event) => {
    action.set(event.detail.action);
    if (event.detail.action !== 'primary') return;
    show(true);
    setTimeout(() => show(false), 1500);
  });
  show(false);
  return { action, element };
}

export const section: GallerySection = {
  id: 'error-state',
  title: 'Error state',
  group: 'Feedback',
  module: '@statebloom/ui/errorState',
  summary:
    'An alert for a failed load, as a centred page block or a compact banner, with up to two recovery actions.',
  render: () => {
    defineErrorState(); // registers <sb-error-state>
    const retried = elementDemo();
    const retrying = signal(false);
    const retry = (): void => {
      retrying.set(true);
      setTimeout(() => retrying.set(false), 1500);
    };
    return html`<div class="gallery-stack">
      <div class="gallery-stack">
        <h3 class="gallery-label">Page, message only</h3>
        ${errorState({ message: 'The member list could not be loaded.' })}
      </div>
      <div class="gallery-stack">
        <h3 class="gallery-label">Page, with retry and a second action</h3>
        ${live(() =>
          errorState({
            action: { label: 'Retry', onActivate: retry, pending: retrying() },
            message: 'The member list could not be loaded.',
            secondaryAction: { label: 'Go back', onActivate: () => undefined },
          })
        )}
      </div>
      <div class="gallery-stack">
        <h3 class="gallery-label">Page, retry in progress</h3>
        ${errorState({
          action: { label: 'Retry', onActivate: () => undefined, pending: true },
          message: 'The member list could not be loaded.',
        })}
      </div>
      <div class="gallery-stack">
        <h3 class="gallery-label">Banner</h3>
        ${errorState({
          message: 'Changes could not be saved. Check your connection.',
          layout: 'banner',
        })}
      </div>
      <div class="gallery-stack">
        <h3 class="gallery-label">Banner, with action</h3>
        ${errorState({
          action: { label: 'Try again', onActivate: () => undefined },
          message: 'Changes could not be saved.',
          layout: 'banner',
        })}
      </div>
      <div class="gallery-stack">
        <h3 class="gallery-label">As an element</h3>
        ${retried.element} ${readout('Last action', () => retried.action())}
      </div>
    </div>`;
  },
};
