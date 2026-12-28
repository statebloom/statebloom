// SyncStatus primitive: a stateless lit-html template function, `syncStatus(opts) =>
// TemplateResult`, one line saying whether the writes made on this device have reached the server:
// offline, saving N changes, retrying, or N changes not sent. The numbers come from the application;
// `syncStatusState()` derives them from a local-first intent log or the worker store handle's sync
// state, with no dependency on `@statebloom/local-first`.
//
// Rules:
//   - Quiet when synced: the line renders empty. It keeps its one-line height in every phase, so
//     the page does not move when it fills or empties.
//   - The phase is announced through `announce()` (polite) when it changes to offline, retrying or
//     not sent, and when it recovers from one of those. The routine synced/saving switch of every
//     write is not announced. The line is not a live region itself, so nothing is spoken twice.
//   - The words carry the state; the colours only repeat it, so forced colours lose nothing.
//
// State without a component: the previous phase is kept per rendered line in a `WeakMap`, read
// through a `ref` callback that lit calls on every render (see `reject-notice.ts`).
import { announce } from '@statebloom/view/announcer';
import { declaredElement, declareElement, type FactoryOptions } from '@statebloom/view/element';
import {
  defineElement,
  html,
  nothing,
  ref,
  tag as resolveTag,
  type TemplateResult,
} from '@statebloom/view';
import { messageSource, type MessageSource } from '@statebloom/view/messages';
import { cn } from './cn.js';
import type { SyncStatusMessages } from './messages.js';

/**
 * Where the writes stand, most urgent first: `offline` (no connection), `stalled` (writes the store
 * stopped sending after its retry cap), `retrying` (a failed attempt is being retried), `saving`
 * (writes on their way), `synced` (nothing waiting).
 */
export type SyncStatusPhase = 'offline' | 'retrying' | 'saving' | 'stalled' | 'synced';

/** The numbers `syncStatus()` shows. */
export interface SyncStatusState {
  /** No connection. */
  readonly offline: boolean;
  /** Writes the server has not confirmed yet: queued, or sent and not answered. */
  readonly pending: number;
  /** Of those, the writes being retried after a failed attempt. Default `0`. */
  readonly retrying?: number;
  /** Of those, the writes the store stopped sending after its retry cap. Default `0`. */
  readonly unanswered?: number;
}

const syncStatusText: MessageSource<SyncStatusMessages> = /* @__PURE__ */ messageSource({
  syncStatus: {
    offline: (pending, mayBeDeleted) => {
      if (pending === 0) {
        return mayBeDeleted
          ? 'Offline. Changes are saved on this device, but the browser may delete them.'
          : 'Offline. Changes are kept on this device.';
      }
      const sent = `Offline. ${pending} ${pending === 1 ? 'change' : 'changes'} will be sent when you are back online.`;
      return mayBeDeleted ? `${sent} Until then the browser may delete them.` : sent;
    },
    retrying: () => 'The server did not answer. Trying again.',
    saving: (pending) => `Saving ${pending} ${pending === 1 ? 'change' : 'changes'}.`,
    stalled: (unanswered) =>
      `${unanswered} ${unanswered === 1 ? 'change' : 'changes'} could not be sent.`,
    synced: 'All changes saved.',
  },
});

/** What `<sb-sync-status>` takes: its attributes and the shared options of `syncStatus()`. */
export const syncStatusDeclaration = /* @__PURE__ */ declareElement({
  display: 'contents',
  messages: syncStatusText,
  props: {
    /**
     * What the browser promises about the data on this device, as the store's `durability()` says. With
     * `'best-effort'` or `'memory'` the offline text says that the browser may delete the changes.
     */
    durability: { type: ['best-effort', 'memory', 'persistent'] },
    /** No connection. */
    offline: false,
    /** Writes the server has not confirmed yet: queued, or sent and not answered. */
    pending: 0,
    /** Of those, the writes being retried after a failed attempt. */
    retrying: 0,
    /** Of those, the writes the store stopped sending after its retry cap. */
    unanswered: 0,
  },
  rootClass: true,
});

/** Options for `syncStatus()`. */
export interface SyncStatusOptions extends FactoryOptions<typeof syncStatusDeclaration> {
  /**
   * Escape-hatch extra classes, merged last through `cn`; once `@statebloom/ui/merge` is loaded, a
   * conflicting utility beats the primitive's own (§9).
   */
  readonly class?: string | undefined;
}

/** The phase a state is in; see {@link SyncStatusPhase} for the order. */
export function syncStatusPhase(state: {
  readonly [K in keyof SyncStatusState]?: SyncStatusState[K] | undefined;
}): SyncStatusPhase {
  if (state.offline) return 'offline';
  if ((state.unanswered ?? 0) > 0) return 'stalled';
  if ((state.retrying ?? 0) > 0) return 'retrying';
  return (state.pending ?? 0) > 0 ? 'saving' : 'synced';
}

/**
 * What `syncStatusState()` reads: an intent log (`intents`) or the number of writes not confirmed
 * yet (`pending`), with the coordinator's lists when there is one. The sync state of the worker
 * store handle (`subscribeSyncState`) and of the coordinator (`syncState()`) carries `pending`,
 * `rejects` and `retrying`, so `{ online, ...state }` fits.
 */
export type SyncStatusSource = {
  readonly online: boolean;
  /** `coordinator.listRejects()`; the entries with `reason: 'unanswered'` are counted. */
  readonly rejects?: ReadonlyArray<{ readonly reason?: string }>;
  /** `coordinator.listRetrying()`. */
  readonly retrying?: ReadonlyArray<unknown>;
} & (
  | {
      /** The log's intents: `coordinator.snapshot().intents` or `localStore.log.intents`. */
      readonly intents: ReadonlyArray<{ readonly status: string }>;
    }
  | {
      /** The writes not confirmed yet, as the store counts them. */
      readonly pending: number;
    }
);

/**
 * The numbers for `syncStatus()` from a local-first intent log or sync state: `pending` counts the
 * `queued` and `pending` intents (or is the given count), `retrying` the retried writes and
 * `unanswered` the rejects with reason `'unanswered'`.
 *
 * ```ts
 * syncStatus(syncStatusState({
 *   online: navigator.onLine,
 *   intents: coordinator.snapshot().intents,
 *   retrying: coordinator.listRetrying(),
 *   rejects: coordinator.listRejects(),
 * }));
 * // In a worker-tier app, from the store handle:
 * store.subscribeSyncState((state) => render(syncStatus(syncStatusState({ online, ...state }))));
 * ```
 */
export function syncStatusState(source: SyncStatusSource): SyncStatusState {
  let pending = 0;
  if ('pending' in source) pending = source.pending;
  else {
    for (const intent of source.intents) {
      if (intent.status === 'queued' || intent.status === 'pending') pending++;
    }
  }
  let unanswered = 0;
  for (const reject of source.rejects ?? []) {
    if (reject.reason === 'unanswered') unanswered++;
  }
  return {
    offline: !source.online,
    pending,
    retrying: source.retrying?.length ?? 0,
    unanswered,
  };
}

const phaseClasses: Record<SyncStatusPhase, string> = {
  offline: 'px-2 bg-warning-soft text-warning-soft-text',
  retrying: 'px-2 bg-warning-soft text-warning-soft-text',
  saving: 'text-text-muted',
  stalled: 'px-2 bg-danger-soft text-danger-soft-text font-medium',
  synced: '',
};

/** Compose the resolved class string for the status line (exported for callers and tests). */
export function syncStatusClass(
  phase: SyncStatusPhase,
  options: { readonly class?: string | undefined } = {}
): string {
  // `min-h-5` is the line height of `text-sm`: the empty synced line keeps the height of a full one.
  return cn(
    'm-0 inline-flex min-h-5 items-center rounded-control text-sm',
    phaseClasses[phase],
    options.class
  );
}

function statusText(
  phase: SyncStatusPhase,
  state: SyncStatusOptions,
  messages: SyncStatusMessages
): string {
  switch (phase) {
    case 'offline':
      return messages.offline(
        state.pending ?? 0,
        state.durability !== undefined && state.durability !== 'persistent'
      );
    case 'stalled':
      return messages.stalled(state.unanswered ?? 0);
    case 'retrying':
      return messages.retrying(state.retrying ?? 0);
    case 'saving':
      return messages.saving(state.pending ?? 0);
    case 'synced':
      return messages.synced;
  }
}

// The phases every write passes through; switching between them is not announced.
const ROUTINE: Readonly<Record<SyncStatusPhase, boolean>> = {
  offline: false,
  retrying: false,
  saving: true,
  stalled: false,
  synced: true,
};
const lastPhases = new WeakMap<Element, SyncStatusPhase>();

function track(phase: SyncStatusPhase, spoken: string): (element?: Element) => void {
  return (element) => {
    if (element === undefined) return;
    const previous = lastPhases.get(element);
    lastPhases.set(element, phase);
    if (previous === phase) return;
    // A first render is announced only when it is not routine (a page that opens offline).
    const recovered = previous !== undefined && !ROUTINE[previous];
    if (!ROUTINE[phase] || recovered) announce(spoken);
  };
}

/**
 * The generic SyncStatus primitive:
 *
 * ```ts
 * syncStatus({ offline: !navigator.onLine, pending: 3 }); // "Offline. 3 changes will be sent…"
 * syncStatus({ ...syncStatusState(source), messages: { synced: i18n.t('sync.saved') } });
 * syncStatus({ ...syncStatusState(source), durability: await store.durability() });
 * ```
 */
export function syncStatus(options: SyncStatusOptions): TemplateResult {
  const { testId } = options;
  const messages = syncStatusText.read(options.messages);
  const phase = syncStatusPhase(options);
  const text = statusText(phase, options, messages);
  return html`<p
    class=${syncStatusClass(phase, options)}
    data-sb-sync-status
    data-phase=${phase}
    data-testid=${testId ?? nothing}
    ${ref(track(phase, text))}
  >
    ${phase === 'synced' ? nothing : text}
  </p>`;
}

/**
 * `<sb-sync-status>`: {@link syncStatus} as an element. Keep it in the page and write the numbers as
 * they change: it announces the changes between phases.
 */
export class SyncStatusElement extends /* @__PURE__ */ declaredElement(syncStatusDeclaration) {
  protected override template(): TemplateResult {
    return syncStatus({
      class: this.rootClass,
      durability: this.durability,
      messages: this.messages,
      offline: this.offline,
      pending: this.pending,
      retrying: this.retrying,
      testId: this.testId,
      unanswered: this.unanswered,
    });
  }
}

/** StateBloom's default tag for the sync status (the `sb-*` prefix, ADR-0006 §2). Pass an explicit tag to
 * {@link defineSyncStatus} to register under another. */
export const SYNC_STATUS_DEFAULT_TAG = 'sb-sync-status';

/**
 * Register {@link SyncStatusElement} under `tag` (default {@link SYNC_STATUS_DEFAULT_TAG}). Registration is
 * caller-invoked, so importing this module has no side effect, and idempotent via `defineElement`.
 */
export function defineSyncStatus(tag: `${string}-${string}` = resolveTag('sync-status')): void {
  defineElement(tag, SyncStatusElement);
}

// The default-prefix tag (see `avatar.ts`).
declare global {
  interface HTMLElementTagNameMap {
    'sb-sync-status': SyncStatusElement;
  }
}
