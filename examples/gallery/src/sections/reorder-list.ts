import { html, keyedRepeat, signal, type Signal, type TemplateResult } from '@statebloom/view';
import {
  defineReorderList,
  reorderList,
  type ReorderListItemMoveDetail,
} from '@statebloom/view/reorder-list';
import { live } from '../live.js';
import type { GallerySection } from '../section.js';

interface Entry {
  readonly id: string;
  readonly title: string;
}

const entries = (...titles: readonly string[]): readonly Entry[] =>
  titles.map((title, index) => ({ id: String(index + 1), title }));

/** What an application does with a move: its data gets the new order, and the list follows. */
const moved =
  (order: Signal<readonly Entry[]>) =>
  ({ from, to }: ReorderListItemMoveDetail): void =>
    order.set(order().toSpliced(from, 1).toSpliced(to, 0, order()[from]!));

const items = (order: readonly Entry[], item: (entry: Entry) => TemplateResult): TemplateResult =>
  html`${keyedRepeat(order, (entry) => entry.id, item)}`;

export const section: GallerySection = {
  id: 'reorder-list',
  title: 'Reorder list',
  group: 'Data display',
  module: '@statebloom/view/reorder-list',
  summary:
    'Your own list, with items the user can move: by dragging, by a menu on each item, and with Alt and an arrow key.',
  keys: [
    { keys: 'Alt + Arrow Up / Alt + Arrow Down (on a handle)', action: 'Move the item one place.' },
    { keys: 'Enter, Space or Arrow Down (on a handle)', action: 'Open the menu of the item.' },
    { keys: 'Arrow Down / Arrow Up (in the menu)', action: 'Move to the next or previous choice.' },
    { keys: 'Enter or Space (in the menu)', action: 'Move the item, and return to its handle.' },
    {
      keys: 'Escape',
      action: 'Close the menu and return to the handle. During a drag, put the item back.',
    },
  ],
  render: () => {
    defineReorderList(); // registers <sb-reorder-list>
    const steps = signal(
      entries('Write the text', 'Draw the pictures', 'Ask two people to read it', 'Print the book')
    );
    const columns = signal(entries('Name', 'Due date', 'Owner'));

    return html`<div class="sb-stack">
      <div class="sb-stack">
        <h3 class="sb-heading sb:text-sm sb:text-text-muted">A numbered list</h3>
        <div class="sb:w-full sb:max-w-sm">
          ${live(() =>
            reorderList(
              { onItemMove: moved(steps) },
              html`<ol class="sb:m-0 sb:ps-6" aria-label="Steps">
                ${items(
                  steps(),
                  ({ id, title }) => html`<li data-reorder-list-item=${id}>${title}</li>`
                )}
              </ol>`
            )
          )}
        </div>
      </div>
      <div class="sb-stack">
        <h3 class="sb-heading sb:text-sm sb:text-text-muted">With handles of your own in front</h3>
        <div class="sb:w-full sb:max-w-sm">
          ${live(() =>
            reorderList(
              { onItemMove: moved(columns) },
              html`<ul
                class="sb:m-0 sb:list-none sb:rounded-surface sb:border sb:border-border sb:p-0"
                role="list"
                aria-label="Columns"
              >
                ${items(
                  columns(),
                  ({ id, title }) =>
                    html`<li
                      class="sb:flex sb:items-center sb:gap-2 sb:p-1"
                      data-reorder-list-item=${id}
                    >
                      <button
                        type="button"
                        ?data-gallery-open=${id === '1'}
                        data-reorder-list-handle
                        hidden
                      ></button
                      >${title}
                    </li>`
                )}
              </ul>`
            )
          )}
        </div>
      </div>
    </div>`;
  },
};
