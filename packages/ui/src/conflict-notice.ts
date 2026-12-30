// ConflictNotice primitive: `conflictNotice(opts) => TemplateResult`, listing every write that lost against
// a newer version on the server. Each shows the fields that differ, with the user's value and the
// server's, and two buttons: keep mine, and use theirs. The data and the actions come from the
// application, as for `rejectNotice()`, so there is no dependency on `@statebloom/store`.
//
// Rules:
//   - Every conflict is listed, in the order given, keyed by `intentId`.
//   - The fields are the application's: `resolveConflict()` of the store gives those that differ.
//     `fieldLabel` names one and `formatValue` shows a value. Text, numbers and booleans need no
//     `formatValue`.
//   - Keep mine calls `keepMine(conflict)`, which writes the change again against the server's revision,
//     and waits for it. Only then the conflict is cleared, so a write that was not stored leaves it
//     listed. If the new write loses too, it is a conflict of its own, with another `intentId`.
//   - Use theirs adopts the server's row where the store can (`adoptConflict`, a local store), else clears
//     the conflict: the synced store gets the row from its feed.
//   - Announcement and focus are those of `rejectNotice()` (`notice-list.ts`). Render it unconditionally.
import { declaredElement, declareElement } from '@statebloom/view/element';
import {
  defineElement,
  html,
  keyedRepeat,
  nothing,
  ref,
  tag as resolveTag,
  type TemplateResult,
} from '@statebloom/view';
import { messageSource, type MessageSource } from '@statebloom/view/messages';
import { button } from './button.js';
import { cn } from './cn.js';
import type { ConflictNoticeMessages } from './messages.js';
import { resolveNotice, trackNotices } from './notice-list.js';

/** One field whose two values differ. */
export interface ConflictNoticeField {
  /** The user's value. */
  readonly attempted?: unknown;
  /** The server's value. */
  readonly current?: unknown;
  readonly field: string;
}

/**
 * One write that lost against a newer version. What `resolveConflict()` of `@statebloom/store` returns
 * fits, for a conflict of a local store's `log.conflicts` or of the synced store's `syncState`.
 */
export interface ConflictNoticeConflict {
  /** The fields that differ, in the order to show them. */
  readonly fields: ReadonlyArray<ConflictNoticeField>;
  readonly intentId: string; // parse-once-exempt: structural input; ui does not depend on store's IntentId brand
  /** What the write does. A `'delete'` has no fields to compare, so its text is `messages.deleteConflict`. */
  readonly op?: 'create' | 'delete' | 'update' | undefined;
}

/**
 * The store calls behind the buttons. The handle of the synced store (`createSyncedStore`) and the write-path
 * coordinator fit as they are, with `resolveConflict`, and so does a local store (`createLocalStore`),
 * with the other two.
 */
export type ConflictNoticeStore = {
  /** Sends the queued writes; called after Keep mine when present. */
  flush?(): void | Promise<void>;
} & (
  | {
      /** Clears a conflict from the list. */
      resolveConflict(intentId: string): void | Promise<void>; // parse-once-exempt: structural port the store's branded method fits
    }
  | {
      /** Takes the server's row, then clears the conflict. */
      adoptConflict(intentId: string): void | Promise<void>; // parse-once-exempt: structural port the store's branded method fits
      /** Clears a conflict from the list and leaves the row as it is. */
      clearConflict(intentId: string): void | Promise<void>; // parse-once-exempt: structural port the store's branded method fits
    }
);

const conflictNoticeText: MessageSource<ConflictNoticeMessages> = /* @__PURE__ */ messageSource({
  conflictNotice: {
    announce: (count) =>
      count === 1
        ? 'A change conflicts with a newer version.'
        : `${count} changes conflict with a newer version.`,
    conflict: 'This was changed on the server after you opened it. Choose which version to keep.',
    deleteConflict:
      'You deleted this, but it was changed on the server after you opened it. Choose which version to keep.',
    empty: 'empty',
    keepMine: 'Keep mine',
    label: 'Changes in conflict',
    mine: 'Yours:',
    theirs: 'On the server:',
    useTheirs: 'Use theirs',
  },
});

/** Options for `conflictNotice()`. */
export interface ConflictNoticeOptions<C extends ConflictNoticeConflict> {
  /**
   * Escape-hatch extra classes on the container, merged last through `cn`; once
   * `@statebloom/ui/merge` is loaded, a conflicting utility beats the primitive's own (§9).
   */
  readonly class?: string | undefined;
  /** Every conflict to list, in order. */
  readonly conflicts: ReadonlyArray<C>;
  /**
   * What a conflict is about, in the user's terms: `"Write the docs" was changed on the server.`
   * Defaults to `messages.conflict`, and to `messages.deleteConflict` for a delete.
   */
  readonly describe?: ((conflict: C) => string) | undefined;
  /** The name of a field, in the user's terms. Defaults to the name in the data. */
  readonly fieldLabel?: ((field: string, conflict: C) => string) | undefined;
  /**
   * Shows a value of a field, for example a date or a list. Default: text, a number and a boolean as they
   * are, `messages.empty` for no value, and JSON for anything else.
   */
  readonly formatValue?: ((value: unknown, field: string, conflict: C) => unknown) | undefined;
  /**
   * Writes the change again against the server's revision, with the conflict's `op`, so that a delete
   * deletes again. A returned promise is awaited before the conflict is cleared; when it rejects, the
   * conflict stays listed.
   */
  readonly keepMine: (conflict: C) => unknown;
  /** Overrides the built-in text. */
  readonly messages?: Partial<ConflictNoticeMessages> | undefined;
  /** Where focus goes when the last conflict is settled: usually the control the change came from. */
  readonly returnFocus?: (() => HTMLElement | null | undefined) | undefined;
  readonly store: ConflictNoticeStore;
  /** Passthrough to `data-testid`, the codebase-wide E2E/unit selector hook. */
  readonly testId?: string | undefined; // parse-once-exempt: a test id (data-testid)
}

/** What `<sb-conflict-notice>` takes: its properties and the shared options of `conflictNotice()`. */
export const conflictNoticeDeclaration = /* @__PURE__ */ declareElement({
  display: 'contents',
  messages: conflictNoticeText,
  properties: {
    /** Every conflict to list, in order. */
    conflicts: undefined as ReadonlyArray<ConflictNoticeConflict> | undefined,
    /** The store calls behind the buttons. */
    store: undefined as ConflictNoticeStore | undefined,
    /** Writes the change again against the server's revision. A returned promise is awaited before the
     * conflict is cleared. */
    keepMine: undefined as ((conflict: never) => unknown) | undefined,
    /** What a conflict is about, in the user's terms. Default: the `conflict` message, or
     * `deleteConflict` for a delete. */
    describe: undefined as ((conflict: never) => string) | undefined,
    /** The name of a field, in the user's terms. Default: the name in the data. */
    fieldLabel: undefined as ((field: string, conflict: never) => string) | undefined,
    /** Shows a value that is no text, for example a date or a list. */
    formatValue: undefined as
      | ((value: unknown, field: string, conflict: never) => unknown)
      | undefined,
    /** Where focus goes when the last conflict is settled: usually the control the change came
     * from. */
    returnFocus: undefined as (() => HTMLElement | null | undefined) | undefined,
  },
  required: ['conflicts', 'store', 'keepMine'],
  rootClass: true,
});

/** What `notice-list.ts` finds the container and its items by. */
const PARTS = { item: 'data-conflict-id', root: 'data-sb-conflict-notice' } as const;

/** Compose the resolved class string for the notice container (exported for callers and tests). */
export function conflictNoticeClass(options: { readonly class?: string | undefined } = {}): string {
  return cn('sb:flex sb:flex-col sb:focus:outline-hidden', options.class);
}

/** Compose the resolved class string for one listed conflict (exported for callers and tests). */
export function conflictNoticeItemClass(): string {
  return cn(
    'sb:flex sb:flex-col sb:gap-3 sb:rounded-control sb:border sb:border-warning-soft-border sb:bg-warning-soft sb:p-3 sb:text-sm sb:text-warning-soft-text sb:focus-visible:outline-hidden sb:focus-visible:ring-focus sb:focus-visible:ring-focus-ring sb:focus-visible:ring-offset-2 sb:focus-visible:ring-offset-surface'
  );
}

/** A value without a `formatValue`. */
function textOf(value: unknown, empty: string): string {
  if (value === undefined || value === null || value === '') return empty;
  return typeof value === 'object' ? JSON.stringify(value) : String(value);
}

async function keep<C extends ConflictNoticeConflict>(
  conflict: C,
  { keepMine, store }: ConflictNoticeOptions<C>
): Promise<void> {
  const { intentId } = conflict;
  await keepMine(conflict);
  await ('clearConflict' in store
    ? store.clearConflict(intentId)
    : store.resolveConflict(intentId));
  await store.flush?.();
}

async function adopt(
  { intentId }: ConflictNoticeConflict,
  store: ConflictNoticeStore
): Promise<void> {
  await ('adoptConflict' in store
    ? store.adoptConflict(intentId)
    : store.resolveConflict(intentId));
}

function fieldRow<C extends ConflictNoticeConflict>(
  { attempted, current, field }: ConflictNoticeField,
  conflict: C,
  options: ConflictNoticeOptions<C>,
  messages: ConflictNoticeMessages
): TemplateResult {
  const { fieldLabel, formatValue } = options;
  const shown = (value: unknown): unknown =>
    formatValue === undefined ? textOf(value, messages.empty) : formatValue(value, field, conflict);
  // Each value has its owner's name in its own text, so it is heard with it, whatever is read first.
  return html`<div data-conflict-field=${field}>
    <dt class="sb:font-semibold">${fieldLabel?.(field, conflict) ?? field}</dt>
    <dd class="sb:m-0 sb:wrap-anywhere">${messages.mine} ${shown(attempted)}</dd>
    <dd class="sb:m-0 sb:wrap-anywhere">${messages.theirs} ${shown(current)}</dd>
  </div>`;
}

function conflictItem<C extends ConflictNoticeConflict>(
  conflict: C,
  options: ConflictNoticeOptions<C>,
  messages: ConflictNoticeMessages
): TemplateResult {
  const { fields, intentId } = conflict;
  const textId = `sb-conflict-notice-${intentId}`;
  return html`<li class=${conflictNoticeItemClass()} tabindex="-1" data-conflict-id=${intentId}>
    <p id=${textId} class="sb:m-0">
      ${
        options.describe?.(conflict) ??
        (conflict.op === 'delete' ? messages.deleteConflict : messages.conflict)
      }
    </p>
    ${
      fields.length === 0
        ? nothing
        : html`<dl class="sb:m-0 sb:flex sb:flex-col sb:gap-2">
            ${keyedRepeat(
              fields,
              (it) => it.field,
              (it) => fieldRow(it, conflict, options, messages)
            )}
          </dl>`
    }
    <div class="sb:flex sb:flex-wrap sb:items-center sb:gap-2">
      ${button(
        {
          attrs: { 'aria-describedby': textId },
          onClick: (event) =>
            void resolveNotice(PARTS, event, intentId, () => keep(conflict, options)),
          size: 'sm',
          tone: 'neutral',
          variant: 'primary',
        },
        messages.keepMine
      )}
      ${button(
        {
          attrs: { 'aria-describedby': textId },
          onClick: (event) =>
            void resolveNotice(PARTS, event, intentId, () => adopt(conflict, options.store)),
          size: 'sm',
          tone: 'neutral',
          variant: 'outline',
        },
        messages.useTheirs
      )}
    </div>
  </li>`;
}

/**
 * The generic ConflictNotice primitive. `resolveConflict` is `@statebloom/store`'s:
 *
 * ```ts
 * conflictNotice({
 *   conflicts: localStore.log.conflicts.map(resolveConflict),
 *   store: localStore,
 *   keepMine: (c) =>
 *     c.op === 'delete'
 *       ? localStore.dispatch(deletionOf(c.entityId, c.serverRevision))
 *       : localStore.update(c.entityId, c.change, { expectedRevision: c.serverRevision }),
 *   describe: (c) => `"${titleOf(c.entityId)}" was changed on the server.`,
 * });
 * conflictNotice({
 *   conflicts: syncState.conflicts.map(resolveConflict),
 *   store: storeHandle,
 *   keepMine: (c) => storeHandle.emit(editOf(c.entityId, c.op, c.change, c.serverRevision)),
 *   formatValue: (value) => (value instanceof Date ? day.format(value) : String(value)),
 * });
 * ```
 */
export function conflictNotice<C extends ConflictNoticeConflict>(
  options: ConflictNoticeOptions<C>
): TemplateResult {
  const { conflicts, testId } = options;
  const messages = conflictNoticeText.read(options.messages);
  const ids = conflicts.map((conflict) => conflict.intentId);
  return html`<div
    class=${conflictNoticeClass(options)}
    tabindex="-1"
    data-sb-conflict-notice
    data-testid=${testId ?? nothing}
    ${ref(trackNotices(PARTS, ids, messages.announce, options.returnFocus))}
  >
    ${
      conflicts.length === 0
        ? nothing
        : // No stylesheet reset ships with the package, so the list clears its own margin and indent.
          html`<ul class="sb:m-0 sb:flex sb:flex-col sb:gap-2 sb:p-0" aria-label=${messages.label}>
            ${keyedRepeat(
              conflicts,
              (conflict) => conflict.intentId,
              (conflict) => conflictItem(conflict, options, messages)
            )}
          </ul>`
    }
  </div>`;
}

/**
 * `<sb-conflict-notice>`: {@link conflictNotice} as an element. Keep it in the page, also while there is
 * nothing to list, and write `conflicts` as they change: it announces the new ones and moves focus on
 * from a settled one. When the host removes it instead, focus goes to `returnFocus()`.
 */
export class ConflictNoticeElement<C extends ConflictNoticeConflict = ConflictNoticeConflict>
  extends /* @__PURE__ */ declaredElement(conflictNoticeDeclaration)
{
  declare conflicts: ReadonlyArray<C> | undefined;
  declare keepMine: ((conflict: C) => unknown) | undefined;
  declare describe: ((conflict: C) => string) | undefined;
  declare fieldLabel: ((field: string, conflict: C) => string) | undefined;
  declare formatValue: ((value: unknown, field: string, conflict: C) => unknown) | undefined;

  protected override template(): TemplateResult {
    return conflictNotice<C>({
      class: this.rootClass,
      conflicts: this.conflicts!,
      describe: this.describe,
      fieldLabel: this.fieldLabel,
      formatValue: this.formatValue,
      keepMine: this.keepMine!,
      messages: this.messages,
      returnFocus: this.returnFocus,
      store: this.store!,
      testId: this.testId,
    });
  }
}

/** StateBloom's default tag for the conflict notice (the `sb-*` prefix, ADR-0006 §2). Pass an explicit tag
 * to {@link defineConflictNotice} to register under another. */
export const CONFLICT_NOTICE_DEFAULT_TAG = 'sb-conflict-notice';

/**
 * Register {@link ConflictNoticeElement} under `tag` (default {@link CONFLICT_NOTICE_DEFAULT_TAG}).
 * Registration is caller-invoked, so importing this module has no side effect, and idempotent via
 * `defineElement`.
 */
export function defineConflictNotice(
  tag: `${string}-${string}` = resolveTag('conflict-notice')
): void {
  defineElement(tag, ConflictNoticeElement);
}

// The default-prefix tag (see `avatar.ts`).
declare global {
  interface HTMLElementTagNameMap {
    'sb-conflict-notice': ConflictNoticeElement;
  }
}
