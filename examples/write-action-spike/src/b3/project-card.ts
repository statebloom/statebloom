import { button, rejectNotice } from '@statebloom/ui';
import {
  announce,
  computed,
  createRef,
  effect,
  html,
  keyedRepeat,
  live,
  nothing,
  ref,
  render,
  signal,
} from '@statebloom/view';
import type { MountProjectCard, Project } from '../contract.js';

const NAME_WRITE = { auditLabel: 'project.name.update' };
const ARCHIVE_WRITE = { auditLabel: 'project.archived.update' };

let cards = 0;

/** What a change asks for, to follow "your change to". */
function describeChange({ archived, name }: Partial<Project>): string {
  const parts: string[] = [];
  if (name !== undefined) parts.push(`rename the project to “${name}”`);
  if (archived !== undefined) parts.push(`${archived ? 'archive' : 'unarchive'} the project`);
  return parts.join(' and ');
}

export const mountProjectCard: MountProjectCard = (container, { id, role, store }) => {
  cards += 1;
  const prefix = `project-card-${cards}`;
  const headingId = `${prefix}-heading`;
  const fieldId = `${prefix}-name`;
  const errorId = `${prefix}-error`;
  const conflictId = `${prefix}-conflict`;

  const host = document.createElement('div');
  container.append(host);
  const heading = createRef<HTMLHeadingElement>();
  const field = createRef<HTMLInputElement>();
  /** The text being edited; `null` while the field follows the project's name. */
  const draft = signal<string | null>(null);
  const blank = signal(false);

  const writes = computed(() => {
    const { conflicts, intents, rejects } = store.log;
    return {
      conflicts: conflicts.filter((c) => c.entityId === id),
      pending: intents
        .filter((i) => i.entityId === id && (i.status === 'queued' || i.status === 'pending'))
        .map((i) => i.id),
      rejects: rejects.filter((r) => r.entityId === id),
    };
  });

  /** A new write would be made against the version a conflict has already found to be old. */
  const blockedByConflict = (): boolean => {
    if (writes().conflicts.length === 0) return false;
    announce('First choose which version of the project to keep.');
    return true;
  };

  const save = (event: SubmitEvent): void => {
    event.preventDefault();
    const project = store.project(id);
    if (project === undefined || role() !== 'editor' || blockedByConflict()) return;
    const name = (draft() ?? project.value.name).trim();
    if (name === '') {
      blank.set(true);
      field.value?.focus();
      announce('Enter a project name. It cannot be blank.');
      return;
    }
    blank.set(false);
    draft.set(null);
    if (name === project.value.name) announce('There are no changes to save.');
    else store.update(id, { name }, NAME_WRITE);
  };

  const toggleArchived = (): void => {
    const project = store.project(id);
    if (project === undefined || role() !== 'editor' || blockedByConflict()) return;
    const archived = !project.value.archived;
    store.update(id, { archived }, ARCHIVE_WRITE);
    announce(archived ? 'Project archived.' : 'Project unarchived.');
  };

  const settleConflicts = (keepMine: boolean): void => {
    const { conflicts } = writes();
    const newest = conflicts.at(-1);
    if (newest === undefined) return;
    const mine: Partial<Project> = Object.assign({}, ...conflicts.map((c) => c.change));
    // The buttons are about to go.
    (field.value ?? heading.value)?.focus();
    draft.set(null);
    store.adoptConflict(newest.intentId);
    for (const { intentId } of conflicts.slice(0, -1)) store.clearConflict(intentId);
    if (keepMine && role() === 'editor') {
      store.update(id, mine, mine.name === undefined ? ARCHIVE_WRITE : NAME_WRITE);
    } else {
      announce('Showing their version of the project.');
    }
  };

  const conflictNotice = () => {
    const { conflicts } = writes();
    const theirs = conflicts.at(-1)?.serverValue;
    if (theirs === undefined) return nothing;
    const mine: Partial<Project> = Object.assign({}, ...conflicts.map((c) => c.change));
    const editor = role() === 'editor';
    return html`<div role="group" aria-labelledby=${conflictId}>
      <p id=${conflictId}>Someone else changed this project first, so your change was not saved.</p>
      <p>
        Their version: “${theirs.name}”, ${theirs.archived ? 'archived' : 'not archived'}. Your
        change: ${describeChange(mine)}.
      </p>
      ${
        editor
          ? button({
              label: 'Keep my change',
              attrs: { 'aria-describedby': conflictId },
              onClick: () => settleConflicts(true),
            })
          : nothing
      }
      ${button({
        label: 'Use their version',
        variant: 'outline',
        attrs: { 'aria-describedby': conflictId },
        onClick: () => settleConflicts(false),
      })}
    </div>`;
  };

  const rejected = () => {
    const { rejects } = writes();
    const describe = ({ change }: { change: Partial<Project> }): string =>
      `The server refused your change to ${describeChange(change)}. It was not saved.`;
    if (role() === 'editor') {
      return rejectNotice({
        rejects,
        store,
        describe,
        reapply: (r) =>
          store.update(id, r.change, r.change.name === undefined ? ARCHIVE_WRITE : NAME_WRITE),
        returnFocus: () => field.value,
      });
    }
    // A person who is now a viewer cannot retry, but has to learn what was lost.
    return keyedRepeat(
      rejects,
      (r) => r.intentId,
      (r) =>
        html`<p>${describe(r)}</p>
          ${button({
            label: 'Dismiss',
            variant: 'outline',
            onClick: () => {
              heading.value?.focus();
              store.acknowledgeReject(r.intentId);
            },
          })}`
    );
  };

  const card = () => {
    const project = store.project(id);
    if (project === undefined) return html`<p>This project is not available.</p>`;
    const { archived, name } = project.value;
    const { conflicts, pending } = writes();
    const conflicted = conflicts.length > 0;
    const blocked = {
      'aria-disabled': conflicted ? 'true' : undefined,
      'aria-describedby': conflicted ? `${headingId} ${conflictId}` : headingId,
    };
    return html`<section aria-labelledby=${headingId}>
      <h2 id=${headingId} tabindex="-1" ${ref(heading)}>${name}</h2>
      ${archived ? html`<p>This project is archived.</p>` : nothing}
      ${
        role() === 'editor'
          ? html`<form novalidate @submit=${save}>
                <label for=${fieldId}>Project name</label>
                <input
                  id=${fieldId}
                  type="text"
                  autocomplete="off"
                  required
                  aria-invalid=${blank() ? 'true' : 'false'}
                  aria-describedby=${blank() ? errorId : nothing}
                  .value=${live(draft() ?? name)}
                  @input=${(event: Event) => {
                    const { value } = event.currentTarget as HTMLInputElement;
                    draft.set(value);
                    if (value.trim() !== '') blank.set(false);
                  }}
                  ${ref(field)}
                />
                ${button({ label: 'Save', type: 'submit', attrs: blocked })}
                ${
                  blank()
                    ? html`<p id=${errorId}>Enter a project name. It cannot be blank.</p>`
                    : nothing
                }
              </form>
              ${button({
                label: archived ? 'Unarchive' : 'Archive',
                variant: 'outline',
                attrs: blocked,
                onClick: toggleArchived,
              })}`
          : html`<p>
              You have view-only access, so you cannot rename or archive this project. Only editors
              can change it.
            </p>`
      }
      <p>${pending.length > 0 ? 'Saving…' : nothing}</p>
      ${conflictNotice()} ${rejected()}
    </section>`;
  };

  const stopRendering = effect(() => {
    const active = document.activeElement;
    // The reject notice moves focus itself.
    const held = host.contains(active) && !active?.closest('[data-sb-reject-notice]');
    render(card(), host);
    if (held && !active?.isConnected) heading.value?.focus();
  });

  let sent: readonly string[] = [];
  let conflictsSeen = 0;
  const stopAnnouncing = effect(() => {
    const { conflicts, pending, rejects } = writes();
    // Refused writes are announced by `rejectNotice`, which a viewer does not get.
    const refused = rejects.some((r) => sent.includes(r.intentId));
    if (conflicts.length > conflictsSeen) {
      announce('Your change was not saved. Someone else changed this project first.');
    } else if (refused) {
      if (role() !== 'editor') announce('Your change was not saved.');
    } else if (
      sent.length > 0 &&
      pending.length === 0 &&
      !conflicts.some((c) => sent.includes(c.intentId))
    ) {
      announce('Project saved.');
    }
    sent = pending;
    conflictsSeen = conflicts.length;
  });

  return () => {
    stopAnnouncing();
    stopRendering();
    render(nothing, host);
    host.remove();
  };
};
