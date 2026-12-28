// The second page: how many tasks have each status. It reads the same store as the table, so it is
// right as soon as a task changes.
import { card } from '@statebloom/ui/card';
import { defineView, html } from '@statebloom/view';
import { STATUSES } from './task';
import { tasks } from './task-store';

export const SummaryPage = defineView({
  tag: 'sb-summary-page',
  state: () => ({}),
  template: () => html`
    <div class="sb-stack">
      <h1 class="sb-heading" data-size="lg">Summary</h1>
      <div class="sb-grid">
        ${STATUSES.map(({ label, value }) =>
          card(
            {},
            html`<div class="sb-stack" data-gap="sm">
              <h2 class="sb-heading" data-size="sm">${label}</h2>
              <p class="sb-text">
                ${tasks().filter(({ status }) => status === value).length} of ${tasks().length}
                tasks
              </p>
            </div>`
          )
        )}
      </div>
    </div>
  `,
});

declare global {
  interface HTMLElementTagNameMap {
    'sb-summary-page': HTMLElement;
  }
}
