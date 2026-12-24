import { button } from '@statebloom/ui/button';
import {
  defineRejectNotice,
  rejectNotice,
  type RejectNoticeReject,
} from '@statebloom/ui/reject-notice';
import { html, signal } from '@statebloom/view/view';
import { live } from '../live.js';
import { readout } from '../readout.js';
import type { GallerySection } from '../section.js';

interface TaskReject extends RejectNoticeReject {
  readonly change: { readonly done?: boolean; readonly title?: string };
  readonly task: string;
}

const examples: readonly TaskReject[] = [
  { change: { done: true }, intentId: 'reject-notice-1', task: 'Write the docs' },
  { change: { title: 'Plan the release' }, intentId: 'reject-notice-2', task: 'Plan release' },
  {
    change: { done: false },
    intentId: 'reject-notice-3',
    reason: 'unanswered',
    task: 'Book the venue',
  },
];

function describeTask(reject: TaskReject): string {
  const { change, task } = reject;
  const what =
    change.title === undefined
      ? `Marking "${task}" ${change.done ? 'done' : 'not done'}`
      : `Renaming "${task}" to "${change.title}"`;
  return reject.reason === 'unanswered'
    ? `${what} has not been saved: the server did not answer.`
    : `${what} was not saved.`;
}

/** `<sb-reject-notice>` over its own list, so resolving a change here leaves the one above alone. */
function elementNotice(): HTMLElement {
  const element = document.createElement('sb-reject-notice');
  let rejects: readonly RejectNoticeReject[] = [{ intentId: 'reject-notice-element' }];
  const show = (): void => {
    element.configuration = {
      describe: () => 'Archiving "Old plans" was not saved.',
      messages: { label: 'Changes not saved, element' },
      reapply: () => undefined,
      rejects,
      store: {
        acknowledgeReject: (id) => {
          rejects = rejects.filter((reject) => reject.intentId !== id);
          show();
        },
      },
    };
  };
  show();
  return element;
}

export const section: GallerySection = {
  id: 'reject-notice',
  title: 'Reject notice',
  group: 'Feedback',
  module: '@statebloom/ui/reject-notice',
  summary:
    'Every change the server refused or never answered, in your own words, each with Retry and Discard.',
  keys: [
    { keys: 'Tab / Shift+Tab', action: 'Move to the next or previous button.' },
    {
      keys: 'Enter or Space',
      action: 'Retry or discard the change the focused button belongs to.',
    },
  ],
  render: () => {
    defineRejectNotice(); // registers <sb-reject-notice>
    const rejects = signal<readonly TaskReject[]>(examples);
    const calls = signal<readonly string[]>([]);
    const call = (entry: string): void => calls.set([...calls(), entry].slice(-2));
    let added = 0;
    const drop = (id: string): void => rejects.set(rejects().filter((r) => r.intentId !== id));
    const store = {
      acknowledgeReject: (id: string) => {
        call(`acknowledgeReject(${id})`);
        drop(id);
      },
      discardUnanswered: (id: string) => {
        call(`discardUnanswered(${id})`);
        drop(id);
      },
      retryUnanswered: (id: string) => {
        call(`retryUnanswered(${id})`);
        drop(id);
      },
    };
    const addReject = (): void => {
      added += 1;
      rejects.set([
        ...rejects(),
        {
          change: { done: true },
          intentId: `reject-notice-added-${added}`,
          task: `Follow-up ${added}`,
        },
      ]);
    };
    return html`<div class="gallery-stack gallery-narrow">
      <h3 class="gallery-label">Refused and unanswered changes</h3>
      ${live(() =>
        rejectNotice({
          describe: describeTask,
          reapply: (reject) => call(`reapply(${JSON.stringify(reject.change)})`),
          rejects: rejects(),
          store,
        })
      )}
      <div class="gallery-row">
        ${button({ on: { click: addReject }, variant: 'outline' }, 'Add a refused change')}
        ${button({ on: { click: () => rejects.set(examples) }, variant: 'ghost' }, 'Reset')}
      </div>
      ${readout('Last store calls', () => calls().join(', ') || 'none yet')}
      <h3 class="gallery-label">As an element</h3>
      ${elementNotice()}
    </div>`;
  },
};
