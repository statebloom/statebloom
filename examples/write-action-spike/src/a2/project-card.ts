import type { EntityId } from '@statebloom/core';
import type { LocalStore } from '@statebloom/local-first';
import { button, card, defineInput, input } from '@statebloom/ui';
import { effect, html, nothing, render, signal } from '@statebloom/view';
import type { MountProjectCard, Project } from '../contract.js';
import { writeAction, type WriteAction } from '../write-action.js';

interface ProjectActions {
  readonly archive: WriteAction<Project, boolean>;
  readonly rename: WriteAction<Project, string>;
}

// The actions remember what became of the last write, so they live as long as the store, not the
// card: a card mounted again, or a second card of the same project, shows the same thing.
const actionsByStore = new WeakMap<LocalStore<Project>, Map<EntityId, ProjectActions>>();

function actionsFor(store: LocalStore<Project>, id: EntityId): ProjectActions {
  let byId = actionsByStore.get(store);
  if (byId === undefined) actionsByStore.set(store, (byId = new Map()));
  let actions = byId.get(id);
  if (actions !== undefined) return actions;

  // `writeAction` listens to the store to announce outcomes. The store calls listeners while a
  // write is still being recorded, which would announce "saved" for a discarded write.
  const deferred: LocalStore<Project> = Object.create(store, {
    subscribe: {
      value: (listener: Parameters<LocalStore<Project>['subscribe']>[0]) =>
        store.subscribe((log) => queueMicrotask(() => listener(log))),
    },
  });
  actions = {
    archive: writeAction({
      store: deferred,
      id,
      auditLabel: 'project.archived.update',
      parse: (archived: boolean) => ({ change: { archived } }),
      says: {
        saved: 'Archive change saved',
        refused: 'The archive change was not saved',
        conflict: 'Someone else changed the project before your archive change',
      },
    }),
    rename: writeAction({
      store: deferred,
      id,
      auditLabel: 'project.name.update',
      parse: (text: string) =>
        text.trim() === ''
          ? { problem: 'Enter a name for the project.' }
          : { change: { name: text.trim() } },
      says: {
        saved: 'Name saved',
        refused: 'The name was not saved',
        conflict: 'Someone else changed the project before your rename',
      },
    }),
  };
  byId.set(id, actions);
  return actions;
}

let cards = 0;

export const mountProjectCard: MountProjectCard = (container, { id, role, store }) => {
  defineInput();
  const { archive, rename } = actionsFor(store, id);
  const uid = `project-card-${++cards}`;
  const draft = signal<string | undefined>(undefined);
  const root = document.createElement('div');

  function save(event: Event): void {
    event.preventDefault();
    const text = draft();
    if (text === undefined) return;
    rename.run(text);
    if (store.project(id)?.value.name === text.trim()) draft.set(undefined);
  }

  // What became of a write. A button here goes away when pressed, so focus moves to `returnTo`.
  function outcome<Input>(
    action: WriteAction<Project, Input>,
    noun: string,
    describe: (value: Partial<Project>) => string,
    returnTo: string
  ): unknown {
    const choice = (label: string, choose: () => void) =>
      button(
        {
          size: 'sm',
          variant: 'outline',
          onClick() {
            choose();
            root.querySelector<HTMLElement>(returnTo)?.focus();
          },
        },
        label
      );
    return action.show<unknown>({
      ready: () => nothing,
      // A viewer gets no controls and no outcomes, and `invalid` shows at the field.
      notAllowed: () => nothing,
      invalid: () => nothing,
      saving: () => html`<p>Saving ${noun}…</p>`,
      saved: () => html`<p>Saved ${noun}.</p>`,
      refused: ({ change, discard, retry }) =>
        html`<p>The server did not save the ${noun}. You wanted ${describe(change)}.</p>
          <div class="flex gap-2">
            ${choice(`Retry ${noun}`, retry)} ${choice(`Discard ${noun}`, discard)}
          </div>`,
      conflict: ({ keepMine, mine, takeTheirs, theirs }) =>
        html`<p>
            Someone else changed this project first. Theirs: ${describe(theirs)}. Yours:
            ${describe(mine)}. Choose one before you change the ${noun} again.
          </p>
          <div class="flex gap-2">
            ${choice(`Keep my ${noun}`, keepMine)} ${choice(`Use their ${noun}`, takeTheirs)}
          </div>`,
    });
  }

  function editor(project: Project): unknown {
    const state = rename.state();
    // Only while this field is still blank: typing clears the error.
    const problem = state.kind === 'invalid' && draft()?.trim() === '' ? state.problem : '';
    return html`<form class="flex flex-col items-start gap-2" novalidate @submit=${save}>
        ${input({
          label: 'Project name',
          value: draft() ?? project.name,
          invalid: problem !== '',
          errorMessage: problem,
          onInput: (text) => draft.set(text),
        })}
        ${button({ type: 'submit', loading: state.kind === 'saving' }, 'Save')}
      </form>
      ${outcome(rename, 'name', (value) => `the name “${value.name}”`, 'input')}
      ${button(
        {
          id: `${uid}-archive`,
          variant: 'outline',
          loading: archive.state().kind === 'saving',
          onClick: () => archive.run(!project.archived),
        },
        project.archived ? 'Restore project' : 'Archive'
      )}
      ${outcome(
        archive,
        'archive change',
        (value) => (value.archived ? 'archived' : 'not archived'),
        `#${uid}-archive`
      )}`;
  }

  function view(): unknown {
    const project = store.project(id)?.value;
    if (project === undefined) return html`<p>This project is not available.</p>`;
    return card(
      {},
      html`<section class="flex flex-col items-start gap-3" aria-labelledby="${uid}-title">
        <h2 id="${uid}-title" class="text-base font-semibold">${project.name}</h2>
        ${project.archived ? html`<p>This project is archived.</p>` : nothing}
        ${
          role() === 'editor'
            ? editor(project)
            : html`<p>
                You have view access. Only editors can rename, archive or restore this project.
              </p>`
        }
      </section>`
    );
  }

  container.append(root);
  const dispose = effect(() => {
    render(view(), root);
  });

  return () => {
    dispose();
    root.remove();
  };
};
