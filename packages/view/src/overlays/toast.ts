// The framework-free toast pub/sub bus: call sites push success/error notices here and the headless
// `ToasterElement` subscribes and renders them. It has no imports at all. Rationale (why a
// `persistent` flag, why `critical()`, why buffering) is in packages/view/DESIGN.md.
//
// Contracts:
//   - Two severities only, `error` and `success`. Persistence is a separate axis
//     (`ToastOptions.persistent`), never a third `ToastType`.
//   - A `persistent: true` toast never starts an auto-dismiss timer (`toaster-element.ts`'s
//     `startTimer`); it stays until the user dismisses it or the emitter calls
//     {@link toast.retract} with the id `emit()` returned. `persistent` defaults to off.
//   - An `error` toast and a toast with an `action` also have no timer unless the call sets an
//     explicit `duration`: a user needs time to read an error or reach an action, and the toaster's
//     F6 key (see `toaster-element.ts`) reaches the stack from anywhere on the page.
//   - `toast.critical(message, options?)` is sugar for
//     `toast.error(message, { ...options, persistent: true })`, a named entry point so persistence
//     is a deliberate choice. Use it only when the failure also has, or should have, a durable
//     inline/page/dialog surface; the toast supplements that surface. `toaster-element.ts`'s header
// says how its speech is routed; guides/design_system_authoring.md has the policy.
//   - Retractions travel on a second channel, `subscribeToastRetractions`, so this module stays
//     import-free.
//   - With no subscriber, emissions are buffered and flushed in order to the first subscriber that
//     connects. The buffer holds at most {@link MAX_BUFFERED_TOASTS} entries (oldest dropped first)
//     and drops entries older than {@link MAX_BUFFERED_AGE_MS}. Retracting a buffered toast removes
//     it.

import type { Dispose } from '../signals.js';

/** The two toast severities this API exposes; see packages/view/DESIGN.md for why only these two. Persistence
 * is a separate axis (`ToastOptions.persistent`) and adds no third value here. */
export type ToastType = 'error' | 'success';

/** A one-shot affordance rendered alongside the dismiss button (e.g. "Undo"). */
export interface ToastAction {
  readonly label: string;
  readonly onClick: () => void;
}

/** Optional per-toast overrides. Every field is optional. */
export interface ToastOptions {
  readonly action?: ToastAction;
  /** Auto-dismiss delay in ms. When omitted, a success toast without an action expires after the
   * toaster's own `duration` attribute (5 seconds unless set, never when `off`), while an `error`
   * toast and a toast with an `action` stay until dismissed; an explicit `duration` applies to every
   * kind. Ignored when `persistent` is true (a persistent toast never starts an auto-dismiss timer at
   * all). */
  readonly duration?: number;
  /**
   * When true, the toast never auto-dismisses: no timer is ever started for it (not "a very long
   * one"). It remains until the user dismisses it or the emitting code calls {@link toast.retract}
   * with its id once the underlying condition resolves. Prefer {@link toast.critical} over setting
   * this directly on `toast.error` unless you have a specific reason not to; see the file header.
   */
  readonly persistent?: boolean;
}

/** One emitted toast, as delivered to a {@link subscribeToasts} listener (e.g. the headless toaster
 * element): its resolved type/message plus any per-toast `action`/`duration`/`persistent` override and
 * a stable id. */
export interface ToastMessage {
  readonly action?: ToastAction;
  readonly duration?: number;
  /** Monotonic id (deterministic for tests; never reused within a session). Returned by
   * {@link toast.error}/{@link toast.success}/{@link toast.critical} so callers of a persistent toast
   * can later {@link toast.retract} it. */
  readonly id: number;
  readonly message: string;
  readonly persistent?: boolean;
  readonly type: ToastType;
}

type ToastListener = (toast: ToastMessage) => void;
type ToastRetractListener = (id: number) => void;

const listeners = new Set<ToastListener>();
const retractListeners = new Set<ToastRetractListener>();
let nextId = 0;

/** Upper bound on toasts held while no toaster is subscribed, and on those that wait in a connected
 * toaster; the oldest is dropped first. Not re-exported. */
export const MAX_BUFFERED_TOASTS = 20;
/** A buffered toast older than this (ms) is discarded rather than flushed to a late subscriber. */
const MAX_BUFFERED_AGE_MS = 30_000;

interface BufferedToast {
  readonly at: number;
  readonly toast: ToastMessage;
}
/** Toasts emitted while `listeners` was empty, in emission order. */
let buffered: BufferedToast[] = [];

function emit(type: ToastType, message: string, options?: ToastOptions): number {
  const id = (nextId += 1);
  const toast: ToastMessage = {
    id,
    message,
    type,
    // exactOptionalPropertyTypes: only set these when actually provided.
    ...(options?.action !== undefined ? { action: options.action } : {}),
    ...(options?.duration !== undefined ? { duration: options.duration } : {}),
    ...(options?.persistent !== undefined ? { persistent: options.persistent } : {}),
  };
  if (listeners.size === 0) {
    const now = Date.now();
    buffered = buffered.filter((entry) => now - entry.at <= MAX_BUFFERED_AGE_MS);
    buffered.push({ at: now, toast });
    if (buffered.length > MAX_BUFFERED_TOASTS) {
      buffered.splice(0, buffered.length - MAX_BUFFERED_TOASTS);
    }
    return id;
  }
  for (const listener of listeners) {
    listener(toast);
  }
  return id;
}

function retract(id: number): void {
  buffered = buffered.filter((entry) => entry.toast.id !== id);
  for (const listener of retractListeners) {
    listener(id);
  }
}

/**
 * Subscribe to emitted toasts. Returns an unsubscribe disposer. The headless toaster element is the
 * sole subscriber in the app, but the contract is open so tests can observe emissions directly.
 */
export function subscribeToasts(listener: ToastListener): Dispose {
  const wasEmpty = listeners.size === 0;
  listeners.add(listener);
  if (wasEmpty && buffered.length > 0) {
    // The first subscriber receives what was emitted while nobody was listening.
    const now = Date.now();
    const pending = buffered.filter((entry) => now - entry.at <= MAX_BUFFERED_AGE_MS);
    buffered = [];
    for (const entry of pending) {
      listener(entry.toast);
    }
  }
  return () => {
    listeners.delete(listener);
  };
}

/**
 * Subscribe to programmatic retractions (a persistent toast whose underlying condition resolved).
 * Returns an unsubscribe disposer. The headless toaster element is the sole subscriber in the app; a
 * retraction for an id it isn't currently showing (already dismissed, or never shown) is a no-op.
 */
export function subscribeToastRetractions(listener: ToastRetractListener): Dispose {
  retractListeners.add(listener);
  return () => {
    retractListeners.delete(listener);
  };
}

/**
 * Framework-free toast API. Only success/error are exposed as severities; persistence is the separate
 * `options.persistent` axis (or the {@link toast.critical} sugar below). The second `options`
 * argument is optional. `error`/`success`/`critical` return the emitted toast's id so a caller of a
 * persistent toast can retract it later; callers that do not need it can ignore the return value.
 */
export const toast = {
  error: (message: string, options?: ToastOptions): number => emit('error', message, options),
  success: (message: string, options?: ToastOptions): number => emit('success', message, options),
  /**
   * Sugar for `toast.error(message, { ...options, persistent: true })`: the named entry point for a
   * critical, recovery-relevant failure. See the file header for why this exists alongside the plain
   * `persistent` option rather than instead of it.
   */
  critical: (message: string, options?: ToastOptions): number =>
    emit('error', message, { ...options, persistent: true }),
  /** Programmatically remove a toast before its (if any) auto-dismiss, primarily for a persistent
   * toast whose underlying condition has resolved. A no-op if `id` isn't currently shown. */
  retract: (id: number): void => retract(id),
} as const;
