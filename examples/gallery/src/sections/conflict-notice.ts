import { button } from '@statebloom/ui/button';
import {
  conflictNotice,
  defineConflictNotice,
  type ConflictNoticeConflict,
} from '@statebloom/ui/conflict-notice';
import { html, signal } from '@statebloom/view';
import { live } from '../live.js';
import { readout } from '../readout.js';
import type { GallerySection } from '../section.js';

interface TaskConflict extends ConflictNoticeConflict {
  readonly task: string;
}

const examples: readonly TaskConflict[] = [
  {
    fields: [
      { attempted: 'Order the steel', current: 'Order steel and bolts', field: 'title' },
      { attempted: '2026-03-02', current: '2026-03-09', field: 'due' },
    ],
    intentId: 'conflict-notice-1',
    task: 'Order steel',
  },
  {
    fields: [{ attempted: ['Ada', 'Grace'], current: [], field: 'people' }],
    intentId: 'conflict-notice-2',
    task: 'Book the venue',
  },
];

const LABELS: Record<string, string> = { due: 'Due date', people: 'Assigned to', title: 'Title' };
const day = new Intl.DateTimeFormat('en', { dateStyle: 'long', timeZone: 'UTC' });

/** A date and a list are no text of their own. */
function show(value: unknown, field: string): string {
  if (Array.isArray(value)) return value.length === 0 ? 'nobody' : value.join(', ');
  return field === 'due' ? day.format(new Date(String(value))) : String(value);
}

/** `<sb-conflict-notice>` over its own list, so settling one here leaves the ones above alone. */
function elementNotice(): HTMLElement {
  const element = document.createElement('sb-conflict-notice');
  Object.assign(element, {
    conflicts: [
      {
        fields: [{ attempted: 'Old plans', current: 'Archived plans', field: 'Name' }],
        intentId: 'conflict-notice-element',
      },
    ],
    describe: () => 'The folder was renamed on the server.',
    keepMine: () => undefined,
    messages: { label: 'Changes in conflict, element' },
    store: {
      resolveConflict: () => {
        element.conflicts = [];
      },
    },
  });
  return element;
}

export const section: GallerySection = {
  id: 'conflict-notice',
  title: 'Conflict notice',
  group: 'Feedback',
  module: '@statebloom/ui/conflict-notice',
  summary:
    'Every change that lost against a newer version, with both values of each field, and the choice between them.',
  keys: [
    { keys: 'Tab / Shift+Tab', action: 'Move to the next or previous button.' },
    {
      keys: 'Enter or Space',
      action: 'Keep your version or take theirs, for the conflict the focused button belongs to.',
    },
  ],
  render: () => {
    defineConflictNotice(); // registers <sb-conflict-notice>
    const conflicts = signal<readonly TaskConflict[]>(examples);
    const calls = signal<readonly string[]>([]);
    const call = (entry: string): void => calls.set([...calls(), entry].slice(-2));
    let added = 0;
    const drop = (id: string): void => conflicts.set(conflicts().filter((c) => c.intentId !== id));
    const store = {
      adoptConflict: (id: string) => {
        call(`adoptConflict(${id})`);
        drop(id);
      },
      clearConflict: (id: string) => {
        call(`clearConflict(${id})`);
        drop(id);
      },
    };
    const addConflict = (): void => {
      added += 1;
      conflicts.set([
        ...conflicts(),
        {
          fields: [{ attempted: 'Call at noon', current: 'Call at three', field: 'title' }],
          intentId: `conflict-notice-added-${added}`,
          task: `Follow-up ${added}`,
        },
      ]);
    };
    return html`<div class="sb-stack w-full max-w-sm">
      <h3 class="sb-heading text-sm text-text-muted">Changes in conflict</h3>
      ${live(() =>
        conflictNotice({
          conflicts: conflicts(),
          describe: ({ task }) => `"${task}" was changed on the server.`,
          fieldLabel: (field) => LABELS[field] ?? field,
          formatValue: show,
          keepMine: ({ task }) => call(`keepMine(${task})`),
          store,
        })
      )}
      <div class="sb-cluster">
        ${button({ onClick: addConflict, variant: 'outline' }, 'Add a conflict')}
        ${button({ onClick: () => conflicts.set(examples), variant: 'ghost' }, 'Reset')}
      </div>
      ${readout('Last calls', () => calls().join(', ') || 'none yet')}
      <h3 class="sb-heading text-sm text-text-muted">As an element</h3>
      ${elementNotice()}
    </div>`;
  },
};
