import type { IntentId } from '@statebloom/core';
import { button } from '@statebloom/ui/button';
import {
  announce,
  batch,
  computed,
  createRef,
  defineView,
  effect,
  html,
  keyedRepeat,
  live,
  nothing,
  ref,
  signal,
  untrack,
} from '@statebloom/view';
import type { MountProjectCard, Project, ProjectCardOptions } from '../contract.js';

/** A write the server did not take. `theirs` is the server's row, set when it answered with a conflict. */
interface Failure {
  readonly change: Partial<Project>;
  readonly intentId: IntentId;
  readonly theirs?: Project;
}

/** An unsaved name, and the saved name it was typed over. */
interface Draft {
  readonly from: string;
  readonly text: string;
}

const describeChange = ({ name, archived }: Partial<Project>): string =>
  name !== undefined ? `Renaming to “${name}”` : archived ? 'Archiving' : 'Unarchiving';

let cards = 0;

const ProjectCard = defineView({
  tag: 'project-card-b1',
  properties: { options: undefined as unknown as ProjectCardOptions },
  state: (inputs, host) => {
    const { id, role, store } = untrack(() => inputs.options());
    const uid = `project-card-${++cards}`;
    const section = createRef<HTMLElement>();
    const field = createRef<HTMLInputElement>();
    const project = computed(() => store.project(id)?.value);
    const draft = signal<Draft | null>(null);
    const blank = signal(false);
    const saved = signal(false);

    const writes = computed(() => {
      const { intents, rejects, conflicts } = store.log;
      return {
        pending: intents.filter(
          (it) => it.entityId === id && (it.status === 'queued' || it.status === 'pending')
        ).length,
        failures: [
          ...rejects.filter((it) => it.entityId === id),
          ...conflicts
            .filter((it) => it.entityId === id)
            .map(({ change, intentId, serverValue }) => ({
              change,
              intentId,
              theirs: serverValue,
            })),
        ] as readonly Failure[],
      };
    });

    // The server's answers arrive while focus is elsewhere, so each outcome is announced.
    let before: { failed: Set<IntentId>; pending: number } | undefined;
    host.addDisposer(
      effect(() => {
        const { pending, failures } = writes();
        const failed = new Set(failures.map((it) => it.intentId));
        if (before !== undefined) {
          const name = untrack(() => project()?.name) ?? 'this project';
          const added = failures.filter((it) => !before!.failed.has(it.intentId));
          if (added.length > 0) {
            saved.set(false);
            for (const { change, theirs } of added) {
              announce(
                `${describeChange(change)} was not saved for “${name}”: ${
                  theirs ? 'somebody else changed the project first' : 'the server refused it'
                }.`
              );
            }
          } else if (pending > 0) {
            saved.set(false);
          } else if (before.pending > 0) {
            saved.set(true);
            announce(`Changes to “${name}” saved.`);
          }
        }
        before = { pending, failed };
      })
    );

    function write(change: Partial<Project>): void {
      store.update(id, change, {
        auditLabel: change.name === undefined ? 'project.archived.update' : 'project.name.update',
      });
    }

    function onSubmit(event: SubmitEvent): void {
      event.preventDefault();
      const current = project();
      const input = field.value;
      if (!current || !input) return;
      const name = input.value.trim();
      if (name === '') {
        blank.set(true);
        input.focus();
        announce('Enter a project name. It cannot be blank.');
        return;
      }
      draft.set(null);
      if (name === current.name) return;
      write({ name });
      announce(`Renamed to “${name}”.`);
    }

    function onInput(event: Event): void {
      const text = (event.target as HTMLInputElement).value;
      blank.set(false);
      draft.set({ from: draft()?.from ?? project()!.name, text });
    }

    function toggleArchived(): void {
      const current = project();
      if (!current) return;
      write({ archived: !current.archived });
      announce(`“${current.name}” ${current.archived ? 'unarchived' : 'archived'}.`);
    }

    /** Write a failed change again, over the server's row when there was a conflict. */
    function retry({ change, intentId, theirs }: Failure): void {
      batch(() => {
        if (theirs) store.adoptConflict(intentId);
        write(change);
        if (!theirs) store.acknowledgeReject(intentId);
      });
    }

    function discard({ intentId, theirs }: Failure): void {
      if (theirs) store.adoptConflict(intentId);
      else store.acknowledgeReject(intentId);
    }

    // A render can remove the focused control (a resolved notice, a changed role).
    // Without this, focus would fall to <body>.
    let hadFocus = false;
    host.addController({
      hostUpdate() {
        hadFocus = host.contains(document.activeElement);
      },
      hostUpdated() {
        if (!hadFocus || host.contains(document.activeElement)) return;
        (host.querySelector<HTMLElement>('li button, input') ?? section.value)?.focus();
      },
    });

    return {
      uid,
      role,
      section,
      field,
      project,
      writes,
      draft,
      blank,
      saved,
      onSubmit,
      onInput,
      toggleArchived,
      retry,
      discard,
    };
  },
  template: (state) => {
    const { uid, section, field } = state;
    const project = state.project();
    if (!project) return html`<p>This project is not available.</p>`;
    const editor = state.role() === 'editor';
    const { pending, failures } = state.writes();
    const draft = state.draft();
    const blank = state.blank();
    const renamedMeanwhile = draft !== null && draft.from !== project.name;
    const describedBy = [blank && `${uid}-error`, renamedMeanwhile && `${uid}-changed`]
      .filter(Boolean)
      .join(' ');

    return html`<section ${ref(section)} tabindex="-1" aria-labelledby=${`${uid}-name`}>
      <h2 id=${`${uid}-name`}>${project.name}</h2>
      <p>Status: ${project.archived ? 'Archived' : 'Active'}</p>
      ${
        editor
          ? html`<form novalidate @submit=${state.onSubmit}>
                <label for=${`${uid}-field`}>Project name</label>
                <input
                  ${ref(field)}
                  id=${`${uid}-field`}
                  autocomplete="off"
                  aria-required="true"
                  aria-invalid=${blank ? 'true' : 'false'}
                  aria-describedby=${describedBy || nothing}
                  .value=${live(draft?.text ?? project.name)}
                  @input=${state.onInput}
                />
                ${button({ type: 'submit' }, 'Save')}
                ${
                  blank
                    ? html`<p id=${`${uid}-error`}>Enter a project name. It cannot be blank.</p>`
                    : nothing
                }
                ${
                  renamedMeanwhile
                    ? html`<p id=${`${uid}-changed`}>
                        The name changed to “${project.name}” while you were typing. Saving will
                        replace it.
                      </p>`
                    : nothing
                }
              </form>
              ${button(
                { variant: 'outline', onClick: state.toggleArchived },
                project.archived ? 'Unarchive' : 'Archive'
              )}`
          : html`<p>You have view-only access. Only editors can rename or archive this project.</p>`
      }
      <p>${pending > 0 ? 'Saving…' : state.saved() ? 'Saved.' : nothing}</p>
      ${
        failures.length === 0
          ? nothing
          : html`<ul aria-label="Changes not saved">
              ${keyedRepeat(
                failures,
                (failure) => failure.intentId,
                (failure) => {
                  const { change, intentId, theirs } = failure;
                  const textId = `${uid}-failure-${intentId}`;
                  const attrs = { 'aria-describedby': textId };
                  return html`<li>
                    <p id=${textId}>
                      ${describeChange(change)} was not saved:
                      ${
                        theirs
                          ? `somebody else changed this project first. Their version is named “${theirs.name}” and is ${theirs.archived ? 'archived' : 'active'}.`
                          : 'the server refused it.'
                      }
                    </p>
                    ${
                      editor
                        ? button(
                            { attrs, onClick: () => state.retry(failure) },
                            theirs ? 'Apply my change' : 'Try again'
                          )
                        : nothing
                    }
                    ${button(
                      { attrs, variant: 'outline', onClick: () => state.discard(failure) },
                      theirs ? 'Keep their version' : 'Dismiss'
                    )}
                  </li>`;
                }
              )}
            </ul>`
      }
    </section>`;
  },
});

export const mountProjectCard: MountProjectCard = (container, options) => {
  const card = new ProjectCard();
  card.options = options;
  container.append(card);
  return () => card.remove();
};
