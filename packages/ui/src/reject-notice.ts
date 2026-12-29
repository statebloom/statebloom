// RejectNotice primitive: a stateless lit-html template function, `rejectNotice(opts) =>
// TemplateResult`, listing every write of a data store that did not go through, each with a
// Retry and a Discard button. The data and the actions come from the application, so it fits the
// coordinator's `listRejects()`, the worker store handle and a `createLocalStore` log alike, with no
// dependency on `@statebloom/store`.
//
// Rules:
//   - Every reject is listed, in the order given, keyed by `intentId`.
//   - The copy is the application's: `describe(reject)` or the generic `messages`. The developer's
//     `auditLabel` is never rendered.
//   - Retry on a refused write calls `reapply(reject)` (a new write of `reject.change`), waits for it,
//     then `acknowledgeReject`, so the change is kept listed until it is written again. Discard
//     acknowledges. An `'unanswered'` write maps to `retryUnanswered` and `discardUnanswered`
//     instead: acknowledging it would do nothing. After either Retry, `store.flush()` runs when the
//     store has one.
//   - New rejects are announced through `announce()` (polite), once per reject, not per render. The
//     list is not a live region itself, so nothing is spoken twice.
//   - Focus: when the user resolves a notice and its item leaves the list, focus moves to the next
//     notice (the previous one when it was the last), else to `returnFocus()`, else to the notice's
//     own container, so the next Tab continues where the notice was. Focus the user moved elsewhere
//     in the meantime is left alone.
//   - Render it unconditionally: with nothing to list it renders an empty container, which keeps
//     the state above and a place for focus to land.
//
// State without a component: the announcement and the focus move need the previous render's list.
// It is kept per rendered container in a `WeakMap`, read through a `ref` callback; lit calls a new
// callback on every render (as `button()`'s `attrs` relies on), and calls the previous one with
// `undefined` when the container leaves the document.
import { announce } from '@statebloom/view/announcer';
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
import type { RejectNoticeMessages } from './messages.js';

/** Why a write is listed: the server refused it, or it never answered within the retry cap. */
export type RejectNoticeReason = 'refused' | 'unanswered';

/**
 * One write that did not go through. `@statebloom/store`'s `SurfacedReject` (from
 * `listRejects()`) and the `IntentReject` entries of a local store's `log.rejects` both fit; an entry
 * without `reason` is a refused write.
 */
export interface RejectNoticeReject {
  readonly intentId: string; // parse-once-exempt: structural input; ui does not depend on store's IntentId brand
  readonly reason?: RejectNoticeReason;
}

/**
 * The store calls behind the buttons. The worker store handle (`createStore`), the write-path
 * coordinator and a local store (`createLocalStore`, refused writes only) fit as they are.
 */
export interface RejectNoticeStore {
  /** Clears a refused write from the list. */
  acknowledgeReject(intentId: string): void | Promise<void>; // parse-once-exempt: structural port the store's branded method fits
  /** Drops an unanswered write and reverts its change. Required when an `'unanswered'` write is listed. */
  discardUnanswered?(intentId: string): void | Promise<void>; // parse-once-exempt: structural port the store's branded method fits
  /** Sends the queued writes; called after a Retry when present. */
  flush?(): void | Promise<void>;
  /** Queues an unanswered write to be sent again. Required when an `'unanswered'` write is listed. */
  retryUnanswered?(intentId: string): void | Promise<void>; // parse-once-exempt: structural port the store's branded method fits
}

const rejectNoticeText: MessageSource<RejectNoticeMessages> = /* @__PURE__ */ messageSource({
  rejectNotice: {
    announce: (count) =>
      count === 1 ? 'A change was not saved.' : `${count} changes were not saved.`,
    discard: 'Discard',
    label: 'Changes not saved',
    refused: 'A change was not saved. The server refused it.',
    retry: 'Retry',
    unanswered: 'A change has not been saved. The server did not answer.',
  },
});

/** Options for `rejectNotice()`. */
export interface RejectNoticeOptions<R extends RejectNoticeReject> {
  /**
   * Escape-hatch extra classes on the container, merged last through `cn`; once
   * `@statebloom/ui/merge` is loaded, a conflicting utility beats the primitive's own (§9).
   */
  readonly class?: string | undefined;
  /**
   * The text of one write, in the user's terms: `Marking "Write the docs" done was not saved.`
   * Defaults to `messages.refused` or `messages.unanswered`.
   */
  readonly describe?: ((reject: R) => string) | undefined;
  /** Overrides the built-in text. */
  readonly messages?: Partial<RejectNoticeMessages> | undefined;
  /**
   * Writes a refused change again, for example `(r) => store.update(r.entityId, r.change)`. A
   * returned promise is awaited before the reject is acknowledged; when it rejects, the write stays
   * listed.
   */
  readonly reapply: (reject: R) => unknown;
  /** Every write to list, in order. */
  readonly rejects: ReadonlyArray<R>;
  /** Where focus goes when the last notice is resolved: usually the control the change came from. */
  readonly returnFocus?: (() => HTMLElement | null | undefined) | undefined;
  readonly store: RejectNoticeStore;
  /** Passthrough to `data-testid`, the codebase-wide E2E/unit selector hook. */
  readonly testId?: string | undefined; // parse-once-exempt: a test id (data-testid)
}

/** What `<sb-reject-notice>` takes: its properties and the shared options of `rejectNotice()`. */
export const rejectNoticeDeclaration = /* @__PURE__ */ declareElement({
  display: 'sb:contents',
  messages: rejectNoticeText,
  properties: {
    /** Every write to list, in order. */
    rejects: undefined as ReadonlyArray<RejectNoticeReject> | undefined,
    /** The store calls behind the buttons. */
    store: undefined as RejectNoticeStore | undefined,
    /** Writes a refused change again, for example `(r) => store.update(r.entityId, r.change)`. A
     * returned promise is awaited before the reject is acknowledged. */
    reapply: undefined as ((reject: never) => unknown) | undefined,
    /** The text of one write, in the user's terms. Default: the `refused` or `unanswered`
     * message. */
    describe: undefined as ((reject: never) => string) | undefined,
    /** Where focus goes when the last notice is resolved: usually the control the change came
     * from. */
    returnFocus: undefined as (() => HTMLElement | null | undefined) | undefined,
  },
  required: ['rejects', 'store', 'reapply'],
  rootClass: true,
});

const itemBase =
  'sb:flex sb:flex-wrap sb:items-center sb:gap-x-3 sb:gap-y-2 sb:rounded-control sb:border sb:p-3 sb:text-sm sb:focus-visible:outline-hidden sb:focus-visible:ring-focus sb:focus-visible:ring-focus-ring sb:focus-visible:ring-offset-2 sb:focus-visible:ring-offset-surface';

// A dotted or a dashed border under forced colors: the two backgrounds collapse to one system color
// there, and the border style is not color-adjusted, so the two reasons stay apart.
const itemReasons: Record<RejectNoticeReason, string> = {
  refused:
    'sb:border-danger-soft-border sb:bg-danger-soft sb:text-danger-soft-text sb:forced-colors:border-dotted',
  unanswered:
    'sb:border-warning-soft-border sb:bg-warning-soft sb:text-warning-soft-text sb:forced-colors:border-dashed',
};

/** Compose the resolved class string for the notice container (exported for callers and tests). */
export function rejectNoticeClass(options: { readonly class?: string | undefined } = {}): string {
  return cn('sb:flex sb:flex-col sb:focus:outline-hidden', options.class);
}

/** Compose the resolved class string for one listed write (exported for callers and tests). */
export function rejectNoticeItemClass(reason: RejectNoticeReason = 'refused'): string {
  return cn(itemBase, itemReasons[reason]);
}

interface NoticeState {
  /** The intent ids of the last render, in order. */
  ids: readonly string[];
  /** The notice the user resolved, until a render no longer lists it. */
  resolving: { readonly id: string; readonly next: string | undefined } | undefined;
}

const noticeStates = new WeakMap<Element, NoticeState>();
// Intent ids whose action is running, so a second activation does not run it twice.
const inFlight = new Set<string>();

function focusAfterResolve(
  root: HTMLElement,
  next: string | undefined,
  returnFocus: (() => HTMLElement | null | undefined) | undefined
): void {
  const active = root.ownerDocument.activeElement;
  // The user moved focus to something still on the page while the action ran: leave it there.
  if (active !== null && active !== root.ownerDocument.body && active.isConnected) return;
  // A container the application removed still holds its last notices, which cannot take focus.
  const items = root.isConnected ? [...root.querySelectorAll<HTMLElement>('[data-reject-id]')] : [];
  const target =
    items.find((item) => item.dataset.rejectId === next) ?? items[0] ?? returnFocus?.() ?? root;
  if (target.isConnected) target.focus();
}

function track(
  ids: readonly string[],
  messages: RejectNoticeMessages,
  returnFocus: RejectNoticeOptions<RejectNoticeReject>['returnFocus']
): (element?: Element) => void {
  let tracked: HTMLElement | undefined;
  return (node) => {
    if (node === undefined) {
      // lit calls the previous render's callback with `undefined` before calling this render's;
      // the container left the document only if it is still out of it once the render is done.
      const left = tracked;
      if (left === undefined) return;
      queueMicrotask(() => {
        const state = noticeStates.get(left);
        if (left.isConnected || state?.resolving === undefined) return;
        state.resolving = undefined;
        focusAfterResolve(left, undefined, returnFocus);
      });
      return;
    }
    // The ref sits on the template's own <div>.
    const element = node as HTMLElement;
    tracked = element;
    const state: NoticeState = noticeStates.get(element) ?? { ids: [], resolving: undefined };
    noticeStates.set(element, state);
    const before = new Set(state.ids);
    const added = ids.filter((id) => !before.has(id)).length;
    state.ids = ids;
    if (added > 0) announce(messages.announce(added));
    const { resolving } = state;
    if (resolving !== undefined && !ids.includes(resolving.id)) {
      state.resolving = undefined;
      // The ref runs before the list below it is committed; focus once the render is done.
      queueMicrotask(() => focusAfterResolve(element, resolving.next, returnFocus));
    }
  };
}

type NoticeAction<R> = (reject: R) => Promise<void>;

function noticeActions<R extends RejectNoticeReject>(
  options: RejectNoticeOptions<R>,
  reason: RejectNoticeReason
): { readonly discard: NoticeAction<R>; readonly retry: NoticeAction<R> } {
  const { store } = options;
  if (reason === 'refused') {
    return {
      discard: async ({ intentId }) => {
        await store.acknowledgeReject(intentId);
      },
      retry: async (reject) => {
        await options.reapply(reject);
        await store.acknowledgeReject(reject.intentId);
        await store.flush?.();
      },
    };
  }
  const { retryUnanswered, discardUnanswered } = store;
  if (retryUnanswered === undefined || discardUnanswered === undefined) {
    throw new Error(
      "rejectNotice: an 'unanswered' write needs store.retryUnanswered and store.discardUnanswered"
    );
  }
  return {
    discard: async ({ intentId }) => {
      await discardUnanswered.call(store, intentId);
    },
    retry: async ({ intentId }) => {
      await retryUnanswered.call(store, intentId);
      await store.flush?.();
    },
  };
}

async function resolveNotice<R extends RejectNoticeReject>(
  event: Event,
  reject: R,
  action: NoticeAction<R>
): Promise<void> {
  const { intentId } = reject;
  if (inFlight.has(intentId)) return;
  const root = (event.currentTarget as Element | null)?.closest('[data-sb-reject-notice]');
  const state = root ? noticeStates.get(root) : undefined;
  if (state !== undefined) {
    const at = state.ids.indexOf(intentId);
    state.resolving = { id: intentId, next: state.ids[at + 1] ?? state.ids[at - 1] };
  }
  inFlight.add(intentId);
  try {
    await action(reject);
  } catch (error) {
    if (state?.resolving?.id === intentId) state.resolving = undefined;
    throw error;
  } finally {
    inFlight.delete(intentId);
  }
}

function noticeItem<R extends RejectNoticeReject>(
  reject: R,
  options: RejectNoticeOptions<R>,
  messages: RejectNoticeMessages
): TemplateResult {
  const reason = reject.reason ?? 'refused';
  const { retry, discard } = noticeActions(options, reason);
  const textId = `sb-reject-notice-${reject.intentId}`;
  return html`<li
    class=${rejectNoticeItemClass(reason)}
    tabindex="-1"
    data-reject-id=${reject.intentId}
    data-reason=${reason}
  >
    <p id=${textId} class="sb:m-0 sb:min-w-0 sb:grow sb:basis-64">
      ${options.describe?.(reject) ?? messages[reason]}
    </p>
    <div class="sb:flex sb:flex-wrap sb:items-center sb:gap-2">
      ${button(
        {
          attrs: { 'aria-describedby': textId },
          onClick: (event) => void resolveNotice(event, reject, retry),
          size: 'sm',
          tone: 'neutral',
          variant: 'primary',
        },
        messages.retry
      )}
      ${button(
        {
          attrs: { 'aria-describedby': textId },
          onClick: (event) => void resolveNotice(event, reject, discard),
          size: 'sm',
          tone: 'neutral',
          variant: 'outline',
        },
        messages.discard
      )}
    </div>
  </li>`;
}

/**
 * The generic RejectNotice primitive:
 *
 * ```ts
 * rejectNotice({
 *   rejects: coordinator.listRejects(),
 *   store: coordinator,
 *   reapply: (r) => coordinator.emit(editOf(r.entityId, r.change)),
 *   describe: (r) => i18n.t('task.notSaved', { title: titleOf(r.entityId) }),
 *   returnFocus: () => taskList.value,
 * });
 * rejectNotice({
 *   rejects: localStore.log.rejects,
 *   store: localStore,
 *   reapply: (r) => localStore.update(r.entityId, r.change),
 * });
 * ```
 */
export function rejectNotice<R extends RejectNoticeReject>(
  options: RejectNoticeOptions<R>
): TemplateResult {
  const { rejects, testId } = options;
  const messages = rejectNoticeText.read(options.messages);
  const ids = rejects.map((reject) => reject.intentId);
  return html`<div
    class=${rejectNoticeClass(options)}
    tabindex="-1"
    data-sb-reject-notice
    data-testid=${testId ?? nothing}
    ${ref(track(ids, messages, options.returnFocus))}
  >
    ${
      rejects.length === 0
        ? nothing
        : // No stylesheet reset ships with the package, so the list clears its own margin and indent.
          html`<ul class="sb:m-0 sb:flex sb:flex-col sb:gap-2 sb:p-0" aria-label=${messages.label}>
            ${keyedRepeat(
              rejects,
              (reject) => reject.intentId,
              (reject) => noticeItem(reject, options, messages)
            )}
          </ul>`
    }
  </div>`;
}

/**
 * `<sb-reject-notice>`: {@link rejectNotice} as an element. Keep it in the page, also while there is
 * nothing to list, and write `rejects` as they change: it announces the new ones and moves focus on
 * from a resolved one. When the host removes it instead, focus goes to `returnFocus()`.
 */
export class RejectNoticeElement<R extends RejectNoticeReject = RejectNoticeReject>
  extends /* @__PURE__ */ declaredElement(rejectNoticeDeclaration)
{
  declare rejects: ReadonlyArray<R> | undefined;
  declare reapply: ((reject: R) => unknown) | undefined;
  declare describe: ((reject: R) => string) | undefined;

  protected override template(): TemplateResult {
    return rejectNotice<R>({
      class: this.rootClass,
      describe: this.describe,
      messages: this.messages,
      reapply: this.reapply!,
      rejects: this.rejects!,
      returnFocus: this.returnFocus,
      store: this.store!,
      testId: this.testId,
    });
  }
}

/** StateBloom's default tag for the reject notice (the `sb-*` prefix, ADR-0006 §2). Pass an explicit tag to
 * {@link defineRejectNotice} to register under another. */
export const REJECT_NOTICE_DEFAULT_TAG = 'sb-reject-notice';

/**
 * Register {@link RejectNoticeElement} under `tag` (default {@link REJECT_NOTICE_DEFAULT_TAG}). Registration is
 * caller-invoked, so importing this module has no side effect, and idempotent via `defineElement`.
 */
export function defineRejectNotice(tag: `${string}-${string}` = resolveTag('reject-notice')): void {
  defineElement(tag, RejectNoticeElement);
}

// The default-prefix tag (see `avatar.ts`).
declare global {
  interface HTMLElementTagNameMap {
    'sb-reject-notice': RejectNoticeElement;
  }
}
