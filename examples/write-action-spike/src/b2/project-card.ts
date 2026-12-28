import type { IntentId } from '@statebloom/core';
import {
  announce,
  effect,
  html,
  keyedRepeat,
  live,
  nothing,
  render,
  signal,
} from '@statebloom/view';
import { unowned } from '@statebloom/view/signals';
import { badge, button, calloutClass, cardClass } from '@statebloom/ui';
import type { MountProjectCard, Project } from '../contract.js';

/** A write that did not go through and waits for the person to decide what to do. */
interface Problem {
  readonly conflict: boolean;
  /** Gives the change up. */
  readonly discard: () => void;
  readonly id: IntentId;
  /** Sends the refused or conflicting change again. */
  readonly retry: () => void;
  readonly text: string;
}

interface CardState {
  readonly conflicted: boolean;
  readonly problems: readonly Problem[];
  readonly project: Project | undefined;
  readonly saving: boolean;
}

const EMPTY_NAME = 'Enter a name. A project name cannot be blank.';

/** Numbers the cards, so that the ids of several on one page stay apart. */
let cards = 0;

function describeChange(change: Partial<Project>): string {
  if (change.name !== undefined) return `rename the project to “${change.name}”`;
  return change.archived ? 'archive the project' : 'restore the project';
}

export const mountProjectCard: MountProjectCard = (container, { id, role, store }) => {
  const uid = `project-card-${++cards}`;
  const root = document.createElement('div');
  container.append(root);

  /** The unsaved text of the field, and the saved name it was typed over. Unset: follow the store. */
  const draft = signal<{ readonly from: string; readonly text: string } | undefined>(undefined);
  const nameError = signal(false);
  const announced = new Set<IntentId>();

  const find = (selector: string) => root.querySelector<HTMLElement>(selector);

  const write = (change: Partial<Project>, auditLabel: string) =>
    store.update(id, change, { auditLabel });

  /** What the card shows. After a conflict that is the server's newer row, not the stale one here. */
  function read(): CardState {
    const projected = store.project(id);
    const { conflicts, rejects, intents } = store.log;
    const mine = conflicts.filter((c) => c.entityId === id);
    const newer = mine.findLast((c) => c.serverRevision > (projected?.revision ?? 0));
    const project: Project | undefined = newer?.serverValue ?? projected?.value;

    const problems: Problem[] = [
      ...mine.map((c): Problem => {
        const theirs = c.serverValue;
        return {
          id: c.intentId,
          conflict: true,
          text: `Somebody else changed this project first, so your request to ${describeChange(c.change)} was not saved. Their version is named “${theirs.name}” and is ${theirs.archived ? 'archived' : 'not archived'}.`,
          retry: () => {
            // Their row first, so that the new write is made against it.
            store.adoptConflict(c.intentId);
            const verb = c.change.archived ? 'archive' : 'restore';
            write(
              c.change,
              c.change.name === undefined ? `project.${verb}` : 'project.name.update'
            );
          },
          discard: () => store.adoptConflict(c.intentId),
        };
      }),
      ...rejects
        .filter((r) => r.entityId === id)
        .map((r): Problem => ({
          id: r.intentId,
          conflict: false,
          text: `The server refused your request to ${describeChange(r.change)}. The change has been undone.`,
          retry: () => {
            store.acknowledgeReject(r.intentId);
            write(r.change, r.auditLabel);
          },
          discard: () => store.acknowledgeReject(r.intentId),
        })),
    ];

    const saving = intents.some(
      (it) => it.entityId === id && (it.status === 'queued' || it.status === 'pending')
    );
    return { project, problems, saving, conflicted: mine.length > 0 };
  }

  /** A write made before a conflict is settled would be refused too: send the person there first. */
  function blockedByConflict(): boolean {
    if (!read().conflicted) return false;
    announce('Not saved. First choose which version of the project to keep.');
    find('[data-conflict] button')?.focus();
    return true;
  }

  function save(event: Event): void {
    event.preventDefault();
    const { project } = read();
    if (role() !== 'editor' || project === undefined) return;
    const name = (draft()?.text ?? project.name).trim();
    if (name === '') {
      nameError.set(true);
      find('input')?.focus();
      announce(EMPTY_NAME);
      return;
    }
    if (blockedByConflict()) return;
    nameError.set(false);
    draft.set(undefined);
    if (name === project.name) {
      announce('The name has not changed.');
      return;
    }
    write({ name }, 'project.name.update');
    announce(`Project renamed to ${name}.`);
  }

  function toggleArchived(): void {
    const { project } = read();
    if (role() !== 'editor' || project === undefined || blockedByConflict()) return;
    const archived = !project.archived;
    write({ archived }, archived ? 'project.archive' : 'project.restore');
    announce(archived ? `${project.name} archived.` : `${project.name} restored.`);
  }

  function form(project: Project) {
    const typed = draft();
    const invalid = nameError();
    const changedMeanwhile = typed !== undefined && typed.from !== project.name;
    const described = [invalid && `${uid}-error`, changedMeanwhile && `${uid}-changed`]
      .filter(Boolean)
      .join(' ');
    return html`<form class="flex flex-col gap-2" novalidate @submit=${save}>
        <label for="${uid}-name">Project name</label>
        <div class="flex flex-wrap items-center gap-2">
          <input
            id="${uid}-name"
            class="min-w-0 grow basis-48 rounded-control border px-3 py-2"
            type="text"
            autocomplete="off"
            required
            aria-invalid=${invalid ? 'true' : 'false'}
            aria-describedby=${described || nothing}
            .value=${live(typed?.text ?? project.name)}
            @input=${(event: Event) => {
              const text = (event.target as HTMLInputElement).value;
              const from = draft()?.from ?? project.name;
              draft.set(text === project.name ? undefined : { text, from });
              if (text.trim() !== '') nameError.set(false);
            }}
          />
          ${button({ type: 'submit' }, 'Save')}
        </div>
        ${invalid ? html`<p id="${uid}-error" class="m-0 text-sm">${EMPTY_NAME}</p>` : nothing}
        ${
          changedMeanwhile
            ? html`<p id="${uid}-changed" class="m-0 text-sm">
                The saved name changed to “${project.name}” while you were typing. Saving replaces
                it.
              </p>`
            : nothing
        }
      </form>
      <div>
        ${button(
          { variant: 'outline', onClick: toggleArchived },
          project.archived ? 'Restore project' : 'Archive project'
        )}
      </div>`;
  }

  function problemItem(problem: Problem, editor: boolean, conflicted: boolean) {
    const textId = `${uid}-problem-${problem.id}`;
    // A refused write cannot be sent again until the conflicts are settled.
    const canRetry = editor && (problem.conflict || !conflicted);
    return html`<li
      class=${calloutClass({ tone: 'warning', class: 'flex flex-col gap-2' })}
      data-conflict=${problem.conflict ? '' : nothing}
    >
      <p id=${textId} class="m-0">${problem.text}</p>
      <div class="flex flex-wrap gap-2">
        ${
          canRetry
            ? button(
                {
                  size: 'sm',
                  attrs: { 'aria-describedby': textId },
                  onClick: problem.retry,
                },
                problem.conflict ? 'Keep my change' : 'Try again'
              )
            : nothing
        }
        ${button(
          {
            size: 'sm',
            variant: 'outline',
            attrs: { 'aria-describedby': textId },
            onClick: problem.discard,
          },
          problem.conflict ? 'Use their version' : 'Dismiss'
        )}
      </div>
    </li>`;
  }

  function card({ project, problems, saving, conflicted }: CardState) {
    const editor = role() === 'editor';
    return html`<section
      class=${cardClass({ class: 'flex flex-col gap-3' })}
      aria-labelledby="${uid}-title"
    >
      <h2 id="${uid}-title" class="m-0 break-words" tabindex="-1">
        ${project?.name ?? 'Project not available'}
      </h2>
      ${project?.archived ? html`<p class="m-0">${badge({}, 'Archived')}</p>` : nothing}
      ${
        editor
          ? nothing
          : html`<p class="m-0 text-sm">
              You have view-only access. Only editors can rename or archive this project.
            </p>`
      }
      ${
        problems.length === 0
          ? nothing
          : html`<ul class="m-0 flex list-none flex-col gap-2 p-0" aria-label="Changes not saved">
              ${keyedRepeat(
                problems,
                (problem) => problem.id,
                (problem) => problemItem(problem, editor, conflicted)
              )}
            </ul>`
      }
      ${editor && project !== undefined ? form(project) : nothing}
      <p class="m-0 min-h-5 text-sm">${saving ? 'Saving…' : nothing}</p>
    </section>`;
  }

  const stop = unowned(() =>
    effect(() => {
      const hadFocus = root.contains(document.activeElement);
      const state = read();
      render(card(state), root);
      // The focused control can go: a settled problem, or a change of role.
      if (hadFocus && !root.contains(document.activeElement)) {
        (find('li button') ?? find('input') ?? find('h2'))?.focus();
      }
      for (const problem of state.problems) {
        if (announced.has(problem.id)) continue;
        announced.add(problem.id);
        announce(problem.text);
      }
    })
  );

  return () => {
    stop();
    render(nothing, root);
    root.remove();
  };
};
