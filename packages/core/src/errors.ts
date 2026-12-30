// One error taxonomy for StateBloom. Domain and application code returns
// `Result<_, DomainError>`; exceptions are reserved for true edges (programmer error,
// unrecoverable host failures). Every member is a discriminated record so callers narrow
// on `kind` and the dev inspector can render any error uniformly. Errors are values and
// are never swallowed.

import type { ParseError } from './parse.js';
import type { EntityId } from './ids.js';

/** A typed query against the local store / projection source failed. */
export interface QueryError {
  cause?: unknown;
  kind: 'query';
  message: string;
  /** Boundary op that produced it, e.g. 'projectMyWork'. */
  op?: string | undefined;
}

/** Replication / sync transport failed (the sync engine or the sync boundary). */
export interface SyncError {
  cause?: unknown;
  kind: 'sync';
  message: string;
}

/**
 * An intent was computed against a stale base (I4 in the write-path proof): its
 * `expectedRevision` no longer matches the authoritative revision. The change is
 * never silently applied — it is surfaced here.
 */
export interface ConflictError {
  entityId: EntityId;
  expectedRevision: number;
  kind: 'conflict';
  message: string;
  serverRevision: number;
}

/** Access was revoked or never granted; a projection must not surface this row. */
export interface PermissionError {
  kind: 'permission';
  message: string;
  resource?: string | undefined;
}

/**
 * The closed taxonomy. Adding a member here forces every exhaustive `switch (e.kind)`
 * to handle it — that is the point.
 *
 * A member's `message` must be fixed text written by the code that builds the error, naming no
 * user data: {@link summarizeError} keeps it unchanged, and that summary reaches trace events and
 * inspection snapshots. Raw exception or transport text, which can quote user input, goes in
 * `cause`.
 */
export type DomainError = ParseError | QueryError | SyncError | ConflictError | PermissionError;

/** Construct a {@link QueryError}. `message` is fixed text (see {@link DomainError}); pass raw
 * exception text as `cause`. */
export function queryError(message: string, op?: string, cause?: unknown): QueryError {
  return { kind: 'query', message, op, cause };
}

/** Construct a {@link SyncError}. `message` is fixed text (see {@link DomainError}); pass raw
 * transport text as `cause`. */
export function syncError(message: string, cause?: unknown): SyncError {
  return { kind: 'sync', message, cause };
}

/** Construct a {@link ConflictError}. */
export function conflictError(
  entityId: EntityId,
  expectedRevision: number,
  serverRevision: number,
  message = `revision conflict: expected ${expectedRevision}, found ${serverRevision}`
): ConflictError {
  return { kind: 'conflict', message, entityId, expectedRevision, serverRevision };
}

/** Construct a {@link PermissionError}. `message` is fixed text (see {@link DomainError}). */
export function permissionError(message: string, resource?: string): PermissionError {
  return { kind: 'permission', message, resource };
}

/**
 * A redacted, serializable view of any domain error for trace events and the dev
 * inspector. Drops `cause`/`received` (which may carry PII or unbounded payloads)
 * and keeps only the discriminant plus the error's fixed message (see {@link DomainError}).
 */
export interface ErrorSummary {
  kind: DomainError['kind'];
  message: string;
}

/** Reduce any {@link DomainError} to its redacted {@link ErrorSummary}. */
export function summarizeError(error: DomainError): ErrorSummary {
  return { kind: error.kind, message: error.message };
}

const ERROR_KINDS: ReadonlySet<string> = new Set([
  'parse',
  'query',
  'sync',
  'conflict',
  'permission',
]);

/** Narrow an unknown (e.g. a caught value) to a member of the taxonomy. */
export function isDomainError(value: unknown): value is DomainError {
  return (
    typeof value === 'object' &&
    value !== null &&
    'kind' in value &&
    typeof (value as { kind: unknown }).kind === 'string' &&
    ERROR_KINDS.has((value as { kind: string }).kind)
  );
}
