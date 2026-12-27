// ─────────────────────────────────────────────────────────────────────────────
// "Marks": a hypothetical bookmark manager, the reference consumer's non-task app.
//
// This module shows that a second app can build its optimistic write path on the kernel's stable
// public API alone. It imports only `@statebloom/local-first` (the curated `.` barrel) and
// `@statebloom/core` (the shared id brands), never `@statebloom/local-first/internal` and never any
// other application code. The public-api-boundary.test.ts guard enforces exactly that by reading this
// file's own source.
//
// It wires the `bookmarks` entity through every generic seam:
//   - EntityOverlayDescriptor  — describes the entity's overlay shape;
//   - EntityMutationAdapter    — teaches the generic submit port this app's routes + response
// envelope (intentionally not a `{ data: { revision } }` shape, to show the
//                                envelope readers are injected, not assumed);
//   - the HTTP submit port, through which the store core sends the writes.
//
// The store core and the Kysely overlay query (bookmark-store.ts) use
// `@statebloom/local-first/internal`, as an application's store worker and projection modules would;
// that is the sanctioned composition seam, not a reach into internals. The overlay logic
// (`optimisticEntity`) is public.
// ─────────────────────────────────────────────────────────────────────────────

import type { EntityId, IntentId, WorkspaceId } from '@statebloom/core';
import {
  createHttpIntentSubmitPort,
  SchemaDowngradeError,
  StoreOwnerError,
  type BootReport,
  type EntityMutationAdapter,
  type EntityOverlayDescriptor,
  type IntentSubmitPort,
  type MutationSender,
  type NewIntent,
} from '@statebloom/local-first';
import type { ReferenceTable } from './schema';

/** The app's audit labels. Both are semantic (dotted) so `coordinator.emit` accepts them. */
export const BOOKMARK_CREATE_LABEL = 'bookmark.create';
export const BOOKMARK_RENAME_LABEL = 'bookmark.rename';

/**
 * The overlayable value of a bookmark — the fields an optimistic intent's `change` may carry.
 * `revision` is tracked by the machine's `BaseRow`, not here.
 */
export interface BookmarkValue {
  folder_id: string;
  sort_order: number;
  title: string;
  url: string;
  workspace_id: string;
}

/** A projected bookmark row (the read model the overlay query returns). */
export interface BookmarkRow {
  id: string;
  /** True when an in-flight (or confirmed-but-not-yet-synced) intent overlays this row. */
  optimistic: boolean;
  sort_order: number;
  title: string;
  url: string;
}

/** A write that lost against a newer row of the server, for the user to decide on. */
export interface ConflictRow {
  bookmarkId: string;
  intentId: string;
  serverRevision: number;
  serverTitle: string;
}

/**
 * The entity's overlay descriptor. Unlike `tasks`, a bookmark is scoped by workspace and
 * folder (two uuid scope columns), overlays two text columns (title/url), and carries an integer
 * `sort_order` passthrough. The default id/revision/deleted_at columns apply. Instantiating the
 * overlay is pure config; no SQL is forked.
 */
export const bookmarkOverlay: EntityOverlayDescriptor<'sort_order'> = {
  baseTable: 'bookmarks',
  scopeColumns: [
    { name: 'workspace_id', pgType: 'uuid' },
    { name: 'folder_id', pgType: 'uuid' },
  ],
  passthroughTypes: { sort_order: 'integer' },
};

/** Columns the overlay COALESCEs from an active intent's `change`. */
export const BOOKMARK_OVERLAY_COLUMNS = ['title', 'url'] as const;

// ── The app's server envelope (intentionally unlike `{ data: { revision } }`) ────────────────────────

/** A 2xx bookmark-mutation response: `{ ok: true, bookmark: { rev } }`. */
interface BookmarkOkBody {
  bookmark: { rev: number };
  ok: true;
}

/** A 409 optimistic-lock response: `{ ok: false, reason: 'stale_revision', head: { rev, record } }`. */
interface BookmarkConflictBody {
  head: { record: Record<string, unknown>; rev: number };
  ok: false;
  reason: 'stale_revision';
}

function readOkRevision(body: unknown): number | undefined {
  if (typeof body !== 'object' || body === null || !('ok' in body)) return undefined;
  const b = body as Partial<BookmarkOkBody>;
  if (b.ok !== true || typeof b.bookmark?.rev !== 'number' || !Number.isFinite(b.bookmark.rev)) {
    return undefined;
  }
  return b.bookmark.rev;
}

/**
 * This app's server answers a replayed `intent_id` with the response it gave the first time, so the
 * `rev` of a 2xx is always the revision this write produced, never a later one. That is the proof
 * `readAck` reports, and it lets a write queued behind this one be rebased onto `rev` instead of
 * conflicting with it.
 */
function readOkAck(body: unknown): { rebaseSiblings: boolean; serverRevision: number } | undefined {
  const serverRevision = readOkRevision(body);
  return serverRevision === undefined ? undefined : { serverRevision, rebaseSiblings: true };
}

function readStaleConflict(
  body: unknown
): { currentRevision: number; currentValue: unknown } | undefined {
  if (typeof body !== 'object' || body === null || !('ok' in body)) return undefined;
  const b = body as Partial<BookmarkConflictBody>;
  if (b.ok !== false || b.reason !== 'stale_revision' || typeof b.head?.rev !== 'number') {
    return undefined;
  }
  return { currentRevision: b.head.rev, currentValue: b.head.record };
}

/**
 * The app's concrete mutation adapter: where a create POSTs (into its folder), where an update
 * PATCHes, and how to read this app's revision / conflict envelope. Lifting these onto the adapter
 * keeps the generic submit port's logic (idempotency, the causal base (I3), and
 * conflict-never-silently-applied (I4)) entity-agnostic.
 */
export const bookmarkAdapter: EntityMutationAdapter = {
  createAuditLabel: BOOKMARK_CREATE_LABEL,
  createPath(workspaceId, change) {
    const folderId = change['folder_id'];
    return typeof folderId === 'string'
      ? `/api/v1/workspaces/${workspaceId}/folders/${folderId}/bookmarks`
      : undefined;
  },
  updatePath(workspaceId, entityId) {
    return `/api/v1/workspaces/${workspaceId}/bookmarks/${entityId}`;
  },
  readAck: readOkAck,
  readRevision: readOkRevision,
  readConflict: readStaleConflict,
};

// ── Commands: pure NewIntent builders (ids/ts are caller-assigned; no randomness in app code) ──

export interface CreateBookmarkInput {
  bookmarkId: EntityId;
  folderId: string;
  id: IntentId;
  sortOrder: number;
  title: string;
  ts: number;
  url: string;
  workspaceId: string;
}

/** A create intent: its `change` carries the full row (identity + overlayable + passthrough). */
export function createBookmarkIntent(
  input: CreateBookmarkInput
): NewIntent<BookmarkValue, ReferenceTable> {
  return {
    id: input.id,
    entityTable: 'bookmarks',
    entityId: input.bookmarkId,
    auditLabel: BOOKMARK_CREATE_LABEL,
    expectedRevision: 0,
    ts: input.ts,
    change: {
      workspace_id: input.workspaceId,
      folder_id: input.folderId,
      title: input.title,
      url: input.url,
      sort_order: input.sortOrder,
    },
  };
}

export interface RenameBookmarkInput {
  bookmarkId: EntityId;
  /** The base revision this edit was computed against (causal base, invariant I3). */
  expectedRevision: number;
  id: IntentId;
  title: string;
  ts: number;
}

/** A rename intent: a partial `change` touching only `title`. */
export function renameBookmarkIntent(
  input: RenameBookmarkInput
): NewIntent<BookmarkValue, ReferenceTable> {
  return {
    id: input.id,
    entityTable: 'bookmarks',
    entityId: input.bookmarkId,
    auditLabel: BOOKMARK_RENAME_LABEL,
    expectedRevision: input.expectedRevision,
    ts: input.ts,
    change: { title: input.title },
  };
}

// ── Write-path assembly (public `@statebloom/local-first` only) ────────────────────────────────

/**
 * The port the store core sends each write through: the generic HTTP submit port bound to this app's
 * `bookmarkAdapter`. `send` is the transport to the app's bookmark API.
 */
export function createBookmarkSubmitPort(
  send: MutationSender,
  workspaceId: WorkspaceId
): IntentSubmitPort<BookmarkValue> {
  return createHttpIntentSubmitPort<BookmarkValue>({
    mutation: bookmarkAdapter,
    send,
    workspaceId,
  });
}

/**
 * What the app tells the user when its store cannot boot for them, or `undefined` when the failure
 * is not one the user can act on. A store of another account may hold writes that account has not
 * sent yet, so it is cleared only when the user says so: the app then boots again with `takeOver`.
 */
export function bootFailureNotice(error: unknown): string | undefined {
  if (error instanceof StoreOwnerError) {
    return (
      'This device holds data of another account, possibly changes it has not sent yet. Sign in ' +
      'with that account, or clear its data from this device and continue.'
    );
  }
  // A newer version of the app wrote the store: this one must not touch it, so it asks for a reload.
  if (error instanceof SchemaDowngradeError) {
    return 'This device holds data of a newer version of Marks. Reload the page to update.';
  }
  return undefined;
}

/**
 * What the app tells the user after a boot that could not load some stored changes into the log, or
 * `undefined` when it loaded every one. The changes are in the kernel's intent
 * quarantine (`readQuarantinedIntents`), where the user can export them before dismissing them
 * (`deleteQuarantinedIntents`). None of them was sent.
 */
export function unrestoredNotice(report: BootReport): string | undefined {
  const count = report.quarantinedAtLoad;
  if (count === 0) return undefined;
  return `${count} ${count === 1 ? 'change' : 'changes'} could not be restored and were not sent.`;
}
