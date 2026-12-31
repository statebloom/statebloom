// The modal dialogs `DialogElement` has open, in the order they were opened (their top-layer order).
// While a modal `<dialog>` is open everything outside it is inert, and Chromium and VoiceOver leave
// it out of the accessibility tree, so content that must stay usable and announced (the toast stack,
// the announcer's live regions) follows the topmost entry here and returns once none is open.
//
// A registry rather than an `overlay-open` event: `dispose()` and removal while open end a modal
// without dispatching `dialog-close`, and a listener on `document` would miss any event a consumer
// stops from propagating. Each close path in `dialog.ts` removes its entry, and listeners run
// synchronously, so a follower has moved before the overlay dispatches `dialog-close` or restores
// focus.
//
// Internal: not re-exported from a barrel. Root-level (not `overlays/`) because `announcer.ts`, a
// root-entry module, follows it. A modal the page opens itself with `showModal()` is not tracked.
// No `document` access, so importing it under SSR is safe.

import type { Dispose } from './signals.js';

const openModals: HTMLDialogElement[] = [];
const listeners = new Set<(raised: boolean) => void>();

/** Tells the followers about a change. `raised`: the topmost open modal dialog closed and opened again in
 * place, which put it above what they had shown in the top layer. */
export function notifyOpenModals(raised = false): void {
  for (const listener of listeners) listener(raised);
}

/** Records `dialog` as the topmost open modal dialog. */
export function addOpenModal(dialog: HTMLDialogElement): void {
  openModals.push(dialog);
  notifyOpenModals();
}

/** Drops `dialog` from the open modal dialogs. A no-op for a dialog that is not recorded. */
export function removeOpenModal(dialog: HTMLDialogElement): void {
  const index = openModals.lastIndexOf(dialog);
  if (index === -1) return;
  openModals.splice(index, 1);
  notifyOpenModals();
}

/** The most recently opened modal dialog that is still open and in the document, or `null`. A dialog
 * removed from the document (or closed natively, before its overlay hears the `close` event) no
 * longer blocks the page, so it is skipped. */
export function topmostOpenModal(): HTMLDialogElement | null {
  return openModals.findLast((dialog) => dialog.isConnected && dialog.open) ?? null;
}

/** Calls `listener` after every change to the open modal dialogs, with the argument of
 * {@link notifyOpenModals}. Returns the unsubscribe. */
export function subscribeOpenModals(listener: (raised: boolean) => void): Dispose {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}
