import type { EntityId } from '@statebloom/core';
import type { LocalStore } from '@statebloom/local-first';
import { badge, button, card, defineInput } from '@statebloom/ui';
import { announce, effect, html, nothing, render, type TemplateResult } from '@statebloom/view';
import type { MountProjectCard, Project } from '../contract.js';
import { type WriteAction, writeAction } from '../write-action.js';

interface Actions {
  readonly archive: WriteAction<Project, boolean>;
  readonly rename: WriteAction<Project, string>;
}

function createActions(store: LocalStore<Project>, id: EntityId): Actions {
  // `writeAction` compares states inside its store listener, but `discard`, `takeTheirs` and `retry`
  // change the store before they finish: listening a microtask later avoids announcing "saved".
  const settled: LocalStore<Project> = Object.create(store, {
    subscribe: {
      value: (listener: Parameters<LocalStore<Project>['subscribe']>[0]) =>
        store.subscribe((log) => queueMicrotask(() => listener(log))),
    },
  });
  return {
    rename: writeAction({
      store: settled,
      id,
      auditLabel: 'project.name.update',
      parse: (text: string) =>
        text.trim() === '' ? { problem: 'Enter a name.' } : { change: { name: text.trim() } },
      says: {
        saved: 'Name saved',
        refused: 'The name was not saved',
        conflict: 'Someone else changed the project. Choose which version to keep.',
      },
    }),
    archive: writeAction({
      store: settled,
      id,
      auditLabel: 'project.archived.update',
      parse: (archived: boolean) => ({ change: { archived } }),
      says: {
        saved: 'Archive change saved',
        refused: 'The archive change was not saved',
        conflict: 'Someone else changed the project. Choose which version to keep.',
      },
    }),
  };
}

// The role is the card's to check, not the actions': they outlive a card, so that one mounted again
// still shows a write under way, refused or in conflict.
const actionsByStore = new WeakMap<LocalStore<Project>, Map<EntityId, Actions>>();

function actionsFor(store: LocalStore<Project>, id: EntityId): Actions {
  let byId = actionsByStore.get(store);
  if (byId === undefined) actionsByStore.set(store, (byId = new Map()));
  let actions = byId.get(id);
  if (actions === undefined) byId.set(id, (actions = createActions(store, id)));
  return actions;
}

interface Words {
  readonly conflict: (mine: Partial<Project>, theirs: Project) => string;
  readonly refused: (change: Partial<Project>) => string;
  readonly saved: string;
  readonly saving: (change: Partial<Project>) => string;
}

const renameWords: Words = {
  saving: ({ name }) => `Saving the name “${name}”…`,
  saved: 'Name saved.',
  refused: ({ name }) => `The server did not accept the name “${name}”.`,
  conflict: (mine, theirs) =>
    `Someone else changed this project first. Their name is “${theirs.name}”, yours is “${mine.name}”.`,
};

const archiveWords: Words = {
  saving: ({ archived }) => (archived ? 'Archiving…' : 'Restoring…'),
  saved: 'Archive change saved.',
  refused: ({ archived }) =>
    `The server did not let this project be ${archived ? 'archived' : 'restored'}.`,
  conflict: (mine, theirs) =>
    `Someone else changed this project first. In their version “${theirs.name}” is ${theirs.archived ? 'archived' : 'not archived'}; you wanted to ${mine.archived ? 'archive' : 'restore'} it.`,
};

/** What became of the last write. `focusBack` takes the focus before a clicked button goes away. */
function outcome<Input>(
  action: WriteAction<Project, Input>,
  words: Words,
  editor: boolean,
  focusBack: () => void
): TemplateResult | typeof nothing {
  const choice = (label: string, act: () => void) =>
    button(
      {
        variant: 'outline',
        size: 'sm',
        onClick: () => {
          focusBack();
          act();
        },
      },
      label
    );
  const line = (text: string, ...buttons: unknown[]) =>
    html`<div class="flex flex-wrap items-center gap-2">
      <p class="m-0 basis-full">${text}</p>
      ${buttons}
    </div>`;
  return action.show<TemplateResult | typeof nothing>({
    ready: () => nothing,
    notAllowed: () => nothing,
    invalid: () => nothing,
    saving: ({ change }) => line(words.saving(change)),
    saved: () => line(words.saved),
    refused: ({ change, retry, discard }) =>
      line(
        words.refused(change),
        editor ? choice('Try again', retry) : nothing,
        choice('Dismiss', discard)
      ),
    conflict: ({ mine, theirs, keepMine, takeTheirs }) =>
      line(
        words.conflict(mine, theirs),
        editor ? choice('Keep mine', keepMine) : nothing,
        choice('Use theirs', takeTheirs)
      ),
  });
}

function write<Input>(action: WriteAction<Project, Input>, input: Input): void {
  if (action.state().kind === 'conflict') announce('Choose which version to keep first.');
  else action.run(input);
}

let cards = 0;

export const mountProjectCard: MountProjectCard = (container, { id, role, store }) => {
  defineInput();
  const { rename, archive } = actionsFor(store, id);
  const headingId = `project-card-${(cards += 1)}`;
  const host = document.createElement('div');
  container.append(host);

  const find = <E extends HTMLElement>(selector: string) => host.querySelector<E>(selector);
  const focusCard = () => find('section')?.focus();
  const focusName = () => find('input')?.focus();
  const focusArchive = () => find('[data-archive] button')?.focus();

  function submit(event: Event): void {
    event.preventDefault();
    const input = find<HTMLInputElement>('input')!;
    const state = rename.state();
    // A blank name replaces the refusal; `run` would leave it in the store behind "Enter a name."
    if (state.kind === 'refused' && input.value.trim() === '') state.discard();
    write(rename, input.value);
    if (input.value.trim() === input.defaultValue) input.value = input.defaultValue;
    else input.focus();
  }

  // A blank name from an earlier mount is not this field's problem. Running the unchanged name clears
  // it; a name that `parse` would trim is left alone, because that run would write.
  const name = store.project(id)?.value.name;
  if (rename.state().kind === 'invalid' && name !== undefined && name === name.trim()) {
    rename.run(name);
  }

  const dispose = effect(() => {
    const project = store.project(id)?.value;
    const editor = role() === 'editor';
    const hadFocus = host.contains(document.activeElement);

    if (project === undefined) {
      render(html`<p>This project is not available.</p>`, host);
      return;
    }
    const renaming = rename.state();
    const archiving = archive.state().kind === 'saving';

    render(
      html`<section aria-labelledby=${headingId} tabindex="-1">
        ${card(
          {},
          html`<div class="flex flex-col gap-3">
            <div class="flex flex-wrap items-center gap-2">
              <h2 id=${headingId} class="m-0">${project.name}</h2>
              ${project.archived ? badge({ tone: 'warning' }, 'Archived') : nothing}
            </div>
            ${
              editor
                ? html`<form class="flex flex-wrap items-end gap-2" novalidate @submit=${submit}>
                    <sb-input
                      error-message=${renaming.kind === 'invalid' ? renaming.problem : ''}
                      ?invalid=${renaming.kind === 'invalid'}
                    >
                      <label
                        >Project name
                        <input
                          autocomplete="off"
                          ?readonly=${renaming.kind === 'saving' || renaming.kind === 'conflict'}
                      /></label>
                    </sb-input>
                    ${button({ type: 'submit', loading: renaming.kind === 'saving' }, 'Save')}
                  </form>`
                : html`<p class="m-0">
                    You can view this project but not change it. Only editors can rename or archive
                    it.
                  </p>`
            }
            ${outcome(rename, renameWords, editor, editor ? focusName : focusCard)}
            ${
              editor
                ? html`<div data-archive>
                    ${button(
                      {
                        variant: 'outline',
                        loading: archiving,
                        onClick: () => write(archive, !project.archived),
                      },
                      project.archived ? 'Restore' : 'Archive'
                    )}
                  </div>`
                : nothing
            }
            ${outcome(archive, archiveWords, editor, editor ? focusArchive : focusCard)}
          </div>`
        )}
      </section>`,
      host
    );

    // `defaultValue` holds the name last put in the field, so that typed text is never overwritten.
    const input = find<HTMLInputElement>('input');
    if (input !== null) {
      if (input.value === input.defaultValue) input.value = project.name;
      input.defaultValue = project.name;
    }
    if (hadFocus && !host.contains(document.activeElement)) focusCard();
  });

  return () => {
    dispose();
    render(nothing, host);
    host.remove();
  };
};
