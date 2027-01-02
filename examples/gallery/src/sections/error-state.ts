import { buttonClass } from '@statebloom/ui/button';
import { defineErrorState, errorState } from '@statebloom/ui/error-state';
import { html, signal } from '@statebloom/view';
import { live } from '../live.js';
import { readout } from '../readout.js';
import type { GallerySection } from '../section.js';

/** `<sb-error-state>` driven by its event: Retry stays pending until the retry is over. */
function elementDemo() {
  const action = signal('none yet');
  const element = document.createElement('sb-error-state');
  Object.assign(element, {
    actionLabel: 'Retry',
    layout: 'banner',
    message: 'The project list could not be loaded.',
    secondaryActionLabel: 'Go back',
  });
  element.addEventListener('action-activate', (event) => {
    action.set(event.detail.action);
    if (event.detail.action !== 'primary') return;
    element.actionPending = true;
    setTimeout(() => {
      element.actionPending = false;
    }, 1500);
  });
  return { action, element };
}

export const section: GallerySection = {
  id: 'error-state',
  title: 'Error state',
  group: 'Feedback',
  module: '@statebloom/ui/error-state',
  summary:
    'An alert for a failed load, as a centred page block or a compact banner, with up to two recovery actions. Or an alert around the lines the page wrote.',
  render: () => {
    defineErrorState(); // registers <sb-error-state>
    const retried = elementDemo();
    const retrying = signal(false);
    const retry = (): void => {
      retrying.set(true);
      setTimeout(() => retrying.set(false), 1500);
    };
    return html`<div class="sb-stack">
      <div class="sb-stack">
        <h3 class="sb-heading sb:text-sm sb:text-text-muted">Page, message only</h3>
        ${errorState({ message: 'The member list could not be loaded.' })}
      </div>
      <div class="sb-stack">
        <h3 class="sb-heading sb:text-sm sb:text-text-muted">
          Page, with retry and a second action
        </h3>
        ${live(() =>
          errorState({
            actionLabel: 'Retry',
            actionPending: retrying(),
            message: 'The member list could not be loaded.',
            onActionActivate: ({ action }) => {
              if (action === 'primary') retry();
            },
            secondaryActionLabel: 'Go back',
          })
        )}
      </div>
      <div class="sb-stack">
        <h3 class="sb-heading sb:text-sm sb:text-text-muted">Page, retry in progress</h3>
        ${errorState({
          actionLabel: 'Retry',
          actionPending: true,
          message: 'The member list could not be loaded.',
        })}
      </div>
      <div class="sb-stack">
        <h3 class="sb-heading sb:text-sm sb:text-text-muted">Banner</h3>
        ${errorState({
          message: 'Changes could not be saved. Check your connection.',
          layout: 'banner',
        })}
      </div>
      <div class="sb-stack">
        <h3 class="sb-heading sb:text-sm sb:text-text-muted">Banner, with action</h3>
        ${errorState({
          actionLabel: 'Try again',
          message: 'Changes could not be saved.',
          layout: 'banner',
        })}
      </div>
      <div class="sb-stack">
        <h3 class="sb-heading sb:text-sm sb:text-text-muted">As an element</h3>
        ${retried.element} ${readout('Last action', () => retried.action())}
      </div>
      <div class="sb-stack">
        <h3 class="sb-heading sb:text-sm sb:text-text-muted">Written lines</h3>
        <sb-error-state layout="banner">
          <p data-error-state-message>The activity log could not be loaded.</p>
          <div data-error-state-actions>
            <a class=${buttonClass({ size: 'sm', variant: 'outline' })} href="#error-state"
              >Load it again</a
            >
          </div>
        </sb-error-state>
      </div>
    </div>`;
  },
};
