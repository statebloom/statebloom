// @vitest-environment happy-dom
// One row that its template cannot show must not stop the store from delivering a synced batch (ADR-0045 §6).
// It lives here because this package depends on both the store and the renderer.
import { expect, it, onTestFinished, vi } from 'vitest';
import { asWorkspaceId } from '@statebloom/core';
import { createSyncedStore, type WorkerLike } from '@statebloom/store';
import { defineView, html, keyedRepeat, onRenderError, signal } from '@statebloom/view';

interface Note {
  readonly author: { readonly name: string } | null;
  readonly id: string;
}

const note = (id: string, name: string | null): Note => ({
  id,
  author: name === null ? null : { name },
});

it('applies a synced batch in full while the template of one row throws', async () => {
  vi.spyOn(console, 'error').mockImplementation(() => {});
  const failed: string[] = [];
  onTestFinished(onRenderError((_error, element) => failed.push(element.id)));
  onTestFinished(() => {
    vi.restoreAllMocks();
  });

  const ids: string[] = [];
  const worker: WorkerLike = {
    onmessage: null,
    postMessage(message) {
      if (message.kind === 'boot') {
        const ready = { kind: 'ready', timing: { phases: {}, totalMs: 0 } } as const;
        queueMicrotask(() => worker.onmessage?.({ data: ready }));
      } else if (message.kind === 'subscribe') ids.push(message.subscriptionId);
    },
    terminate() {},
  };
  const store = await createSyncedStore({
    schedule: (flush) => flush(),
    userId: 'user-1',
    watchdog: { startTimer: () => () => {} },
    worker,
    workspaceId: asWorkspaceId('11111111-1111-1111-1111-111111111111'),
  });
  defineView({
    tag: 'synced-batch-row',
    properties: { note: note('', '') },
    state: () => ({}),
    template: (_state, inputs) => html`<b>${inputs.note().author!.name}</b>`,
    fallback: () => html`<i>unreadable</i>`,
  });
  const rows = signal<readonly Note[]>([]);
  const List = defineView({
    tag: 'synced-batch-list',
    state: () => ({}),
    template: () =>
      html`${keyedRepeat(
        rows(),
        (row) => row.id,
        (row) => html`<synced-batch-row id=${row.id} .note=${row}></synced-batch-row>`
      )}`,
  });
  const list = new List();
  document.body.append(list);
  onTestFinished(() => list.remove());
  const notes = store.source<object, Note>('notes');
  const later = vi.fn();
  notes.subscribe({}, (delta) => {
    if (delta.type === 'reset') rows.set(delta.result.rows);
  });
  notes.subscribe({}, later);

  const deliver = (next: Note[]): void => {
    for (const subscriptionId of ids) {
      const result = { count: next.length, rows: next, start: 0 };
      worker.onmessage?.({
        data: { delta: { result, type: 'reset' }, kind: 'delta', subscriptionId },
      });
    }
  };
  const shown = (): string[] =>
    [...list.querySelectorAll('synced-batch-row')].map((row) => row.textContent ?? '');
  deliver([note('a', 'Ada'), note('b', 'Bo'), note('c', 'Cy')]);
  expect(shown()).toEqual(['Ada', 'Bo', 'Cy']);

  deliver([note('a', 'Ann'), note('b', null), note('c', 'Cleo'), note('d', 'Di')]);
  expect(shown()).toEqual(['Ann', 'unreadable', 'Cleo', 'Di']);
  expect(failed).toEqual(['b']);
  expect(later).toHaveBeenCalledTimes(2);
});
