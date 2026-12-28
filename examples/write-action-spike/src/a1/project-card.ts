import type { EntityId } from '@statebloom/core';
import type { LocalStore } from '@statebloom/local-first';
import { button } from '@statebloom/ui/button';
import { announce, effect, html, live, nothing, render, signal } from '@statebloom/view';
import type { MountProjectCard, Project } from '../contract.js';
import { writeAction, type WriteAction } from '../write-action.js';

interface Writes {
  readonly archive: WriteAction<Project, boolean>;
  /** Speaks the server's answers while a card is mounted. Returns how to stop. */
  listen(): () => void;
  readonly rename: WriteAction<Project, string>;
}

// A project's writes outlive its card: an answer that arrives after a card was removed is still shown
// by the next one. Cards of the same project share them.
const writesByStore = new WeakMap<LocalStore<Project>, Map<EntityId, Writes>>();

function createWrites(store: LocalStore<Project>, id: EntityId): Writes {
  const listeners: Parameters<LocalStore<Project>['subscribe']>[0][] = [];
  // `writeAction` subscribes for good, and judges the state in the middle of its own two-step writes,
  // where it would announce "saved" for a write that was only dismissed. So it hears of a change from
  // us: only while a card is mounted, and after the step that made the change has finished.
  const source: LocalStore<Project> = Object.create(store, {
    subscribe: {
      value: (listener: (typeof listeners)[number]) => {
        listeners.push(listener);
        return () => {};
      },
    },
  });
  // No `allowed`: it would hide the answer to a write from a person who has since become a viewer.
  // The card offers a viewer no way to write.
  const rename = writeAction<Project, string>({
    auditLabel: 'project.name.update',
    id,
    parse: (text) =>
      text.trim() === ''
        ? { problem: 'Enter a name. A project name cannot be blank.' }
        : { change: { name: text.trim() } },
    says: {
      conflict: 'Someone else changed the project first. Choose which name to keep.',
      refused: 'The name was not saved.',
      saved: 'Name saved.',
    },
    store: source,
  });
  const archive = writeAction<Project, boolean>({
    auditLabel: 'project.archived.update',
    id,
    parse: (archived) => ({ change: { archived } }),
    says: {
      conflict:
        'Someone else changed the project first. Choose whether to keep your archive change.',
      refused: 'The archive change was not saved.',
      saved: 'Archive change saved.',
    },
    store: source,
  });

  return {
    archive,
    rename,
    listen() {
      let listening = true;
      const hear = (): void =>
        queueMicrotask(() => {
          if (!listening) return;
          const { log } = store;
          for (const listener of listeners) listener(log);
        });
      const unsubscribe = store.subscribe(hear);
      hear();
      return () => {
        listening = false;
        unsubscribe();
      };
    },
  };
}

function writesFor(store: LocalStore<Project>, id: EntityId): Writes {
  let byId = writesByStore.get(store);
  if (byId === undefined) writesByStore.set(store, (byId = new Map()));
  let writes = byId.get(id);
  if (writes === undefined) byId.set(id, (writes = createWrites(store, id)));
  return writes;
}

let cards = 0;

export const mountProjectCard: MountProjectCard = (container, { id, role, store }) => {
  const { archive, listen, rename } = writesFor(store, id);
  const prefix = `project-card-${++cards}`;
  const root = document.createElement('div');
  /** What the person typed and has not saved. */
  const draft = signal<string | undefined>(undefined);

  const project = (): Project => {
    const row = store.project(id);
    if (row === undefined) throw new Error('mountProjectCard: the store has no such project');
    return row.value;
  };

  // A complaint about a blank name ends when the name is no longer blank. Running the current name
  // changes nothing but drops the complaint.
  const dropComplaint = (): void => {
    if (rename.state().kind === 'invalid') rename.run(project().name);
  };

  function save(event: SubmitEvent): void {
    event.preventDefault();
    const { kind } = rename.state();
    if (kind === 'saving') return announce('Still saving the last name. Try again in a moment.');
    if (kind === 'conflict') return announce('First choose which name to keep.');
    const field = root.querySelector('input')!;
    rename.run(field.value);
    const after = rename.state();
    if (after.kind !== 'invalid') return draft.set(undefined);
    field.focus();
    announce(after.problem);
  }

  function toggleArchived(): void {
    const { kind } = archive.state();
    if (kind === 'saving') return announce('Still saving. Try again in a moment.');
    if (kind === 'conflict') return announce('First answer the archive conflict.');
    archive.run(!project().archived);
  }

  /** A button that answers the server. It settles the name field's draft too, where asked. */
  const choice = (label: string, answer: () => void, dropsDraft = false) =>
    button(
      {
        onClick() {
          answer();
          if (dropsDraft) draft.set(undefined);
        },
        size: 'sm',
        variant: 'outline',
      },
      label
    );

  const renameStatus = (editor: boolean) =>
    rename.show<unknown>({
      conflict: ({ keepMine, mine, takeTheirs, theirs }) => html`
        <p>
          Someone else changed this project first. Their name: “${theirs.name}”. Your name:
          “${mine.name}”.
        </p>
        ${choice('Use their name', takeTheirs, true)}
        ${editor ? choice('Keep my name', keepMine, true) : nothing}
      `,
      invalid: ({ problem }) => html`<p id="${prefix}-problem">${problem}</p>`,
      notAllowed: () => nothing,
      ready: () => nothing,
      refused: ({ change, discard, retry }) => html`
        <p>The server refused the new name. “${change.name}” was not saved.</p>
        ${editor ? choice('Retry rename', retry, true) : nothing}
        ${choice('Dismiss rename error', discard)}
      `,
      saved: () => html`<p>Name saved.</p>`,
      saving: () => html`<p>Saving the name…</p>`,
    });

  const archiveStatus = (editor: boolean, archived: boolean) =>
    archive.show<unknown>({
      conflict: ({ keepMine, mine, takeTheirs, theirs }) => html`
        <p>
          Someone else changed this project first. Their version is
          ${theirs.archived ? 'archived' : 'not archived'} and named “${theirs.name}”. You wanted to
          ${mine.archived ? 'archive' : 'unarchive'} it.
        </p>
        ${choice('Use their version', takeTheirs)}
        ${
          editor
            ? choice(mine.archived ? 'Archive it anyway' : 'Unarchive it anyway', keepMine)
            : nothing
        }
      `,
      invalid: ({ problem }) => html`<p>${problem}</p>`,
      notAllowed: () => nothing,
      ready: () => nothing,
      refused: ({ change, discard, retry }) => html`
        <p>
          The server refused the change. The project was not
          ${change.archived ? 'archived' : 'unarchived'}.
        </p>
        ${editor ? choice('Retry archive change', retry) : nothing}
        ${choice('Dismiss archive error', discard)}
      `,
      saved: () => html`<p>Project ${archived ? 'archived' : 'unarchived'}.</p>`,
      saving: ({ change }) => html`<p>${change.archived ? 'Archiving…' : 'Unarchiving…'}</p>`,
    });

  function view() {
    const { archived, name } = project();
    const editor = role() === 'editor';
    const { kind } = rename.state();
    const invalid = kind === 'invalid';
    const archiveKind = archive.state().kind;
    return html`<section aria-labelledby="${prefix}-heading">
      <h2 id="${prefix}-heading" tabindex="-1">${name}</h2>
      ${archived ? html`<p>Archived</p>` : nothing}
      ${
        editor
          ? html`<form novalidate @submit=${save}>
              <label for="${prefix}-name">Project name</label>
              <input
                id="${prefix}-name"
                autocomplete="off"
                required
                aria-invalid=${invalid ? 'true' : 'false'}
                aria-describedby=${invalid ? `${prefix}-problem` : nothing}
                .value=${live(draft() ?? name)}
                @input=${(event: Event) => {
                  const { value } = event.target as HTMLInputElement;
                  draft.set(value === project().name ? undefined : value);
                  if (value.trim() !== '') dropComplaint();
                }}
              />
              ${button(
                {
                  attrs: {
                    'aria-disabled': kind === 'saving' || kind === 'conflict' ? 'true' : undefined,
                  },
                  type: 'submit',
                },
                'Save'
              )}
            </form>`
          : html`<p>You can only view this project. Only editors can rename or archive it.</p>`
      }
      ${renameStatus(editor)}
      ${
        editor
          ? button(
              {
                attrs: {
                  'aria-disabled':
                    archiveKind === 'saving' || archiveKind === 'conflict' ? 'true' : undefined,
                },
                onClick: toggleArchived,
                variant: 'outline',
              },
              archived ? 'Unarchive' : 'Archive'
            )
          : nothing
      }
      ${archiveStatus(editor, archived)}
    </section>`;
  }

  dropComplaint();
  container.append(root);
  const stopRendering = effect(() => {
    const hadFocus = root.contains(document.activeElement);
    render(view(), root);
    // The focused control can go: an answered notice, or the form when the role changes.
    if (hadFocus && !root.contains(document.activeElement)) {
      (root.querySelector('input') ?? root.querySelector('h2'))?.focus();
    }
  });
  const stopListening = listen();

  return () => {
    stopListening();
    stopRendering();
    render(nothing, root);
    root.remove();
  };
};
