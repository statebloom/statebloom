import { asEntityId, type EntityId } from '@statebloom/core';
import { createLocalStore, listConflicts, type LocalStore } from '@statebloom/store';
import { button } from '@statebloom/ui/button';
import { input } from '@statebloom/ui/input';
import { computed, defineView, html, keyedRepeat, nothing, signal } from '@statebloom/view';

interface Note {
  readonly title: string;
}
interface ServerNote extends Note {
  readonly id: string;
  readonly revision: number;
}

export const NotesPage = defineView({
  tag: 'sb-notes-page',
  state: (_inputs, host) => {
    const store = signal<LocalStore<Note> | null>(null);
    const ids = signal<readonly EntityId[]>([]);
    const editing = signal<EntityId | null>(null);
    const draft = signal('');
    void fetch('/api/notes')
      .then((response) => response.json())
      .then((notes: readonly ServerNote[]) => {
        const base = Object.fromEntries(
          notes.map(({ id, revision, title }) => [id, { revision, value: { title } }])
        );
        store.set(createLocalStore<Note>({ base, signalFactory: signal }));
        ids.set(notes.map(({ id }) => asEntityId(id)));
      })
      .catch(() => {});
    const notes = computed(() =>
      ids().map((id) => ({ id, title: store()?.project(id)?.value.title ?? '' }))
    );
    const conflicts = computed(() => {
      const open = store();
      return open === null ? [] : listConflicts(open.log);
    });

    const write = async (id: EntityId, title: string) => {
      const notesStore = store()!;
      const revision = notesStore.project(id)!.revision;
      const intent = notesStore.update(id, { title });
      const response = await fetch(`/api/notes/${id}`, {
        body: JSON.stringify({ revision, title }),
        headers: { 'content-type': 'application/json' },
        method: 'PUT',
      });
      const answer = (await response.json()) as ServerNote;
      notesStore.applyServerResult(
        intent,
        response.ok
          ? { rebaseSiblings: true, serverRevision: answer.revision, kind: 'ack' }
          : {
              serverRevision: answer.revision,
              serverValue: { title: answer.title },
              kind: 'conflict',
            }
      );
    };
    const focus = async (selector: string) => {
      await host.updateComplete;
      host.querySelector<HTMLElement>(selector)?.focus();
    };
    const edit = (id: EntityId, title: string) => {
      draft.set(title);
      editing.set(id);
      void focus('input');
    };
    const stop = (title: string) => {
      editing.set(null);
      void focus(`[aria-label="Edit ${title}"]`);
    };
    return { conflicts, draft, edit, editing, focus, notes, stop, store, write };
  },
  template: ({ conflicts, draft, edit, editing, focus, notes, stop, store, write }) => html`
    <h1>Notes</h1>
    <div role="status">
      ${conflicts().map(({ change, entityId, fields, intentId }) => {
        const mine = change.title ?? '';
        const theirs = fields.find(({ field }) => field === 'title')?.current ?? mine;
        const settle = (keep: boolean) => {
          store()!.adoptConflict(intentId);
          if (keep) void write(entityId, mine);
          void focus(`[aria-label="Edit ${keep ? mine : theirs}"]`);
        };
        return html`
          <p>Someone else changed this note.</p>
          <p>Yours: ${mine}</p>
          <p>Theirs: ${theirs}</p>
          ${button({ onClick: () => settle(true) }, 'Keep mine')}
          ${button({ onClick: () => settle(false) }, 'Use theirs')}
        `;
      })}
    </div>
    <ul>
      ${keyedRepeat(
        notes(),
        ({ id }) => id,
        ({ id, title }) =>
          editing() === id
            ? html`<li>
                <form
                  @submit=${(event: Event) => {
                    event.preventDefault();
                    void write(id, draft());
                    stop(draft());
                  }}
                >
                  ${input({ label: 'Title', onInput: (text) => draft.set(text), value: draft() })}
                  ${button({ type: 'submit' }, 'Save')}
                  ${button({ onClick: () => stop(title) }, 'Cancel')}
                </form>
              </li>`
            : html`<li>
                ${title || nothing}
                ${button({ label: `Edit ${title}`, onClick: () => edit(id, title) }, 'Edit')}
              </li>`
      )}
    </ul>
  `,
});
