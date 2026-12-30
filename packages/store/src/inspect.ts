// The dev-inspection snapshot: one immutable, redacted value pulled from the worker over the
// `inspect` protocol channel. Raw intent `change` payloads and projection params are redacted here:
// strings, numbers and keys that are not plain identifiers become tags, except the window and count
// numbers in params (`redact()` in `@statebloom/observe` says which). Booleans in params and keys
// that are plain identifiers stay, so never key data by a name. Entity ids, audit labels, intent ids and
// subscription ids can hold personal data too, so each becomes a tag that stays the same for the
// session (`createIdTags`): two steps on one entity show one tag. What stays as it is comes from the
// code or is a measure: projection names, statuses, revisions, counts and times. Headless.
import { redact, type Redacted, type TraceEvent } from '@statebloom/observe';
import { idKey, rowKey } from './id-key.js';
import type { IntentLog } from './intent/machine.js';

/** What a tag stands for, and the word it starts with. */
type Tagged = 'entity' | 'intent' | 'label' | 'subscription';

/** Gives the tag of an id, such as `‹entity 1›`. `key` tells ids apart where `id` alone does not. */
export type IdTags = (
  of: Tagged,
  id: string, // parse-once-exempt: any id of the snapshot, compared for equality only
  key?: string
) => string;

/**
 * The tags of one session, for {@link buildInspectionSnapshot}. Make one when the store opens and keep
 * it: it numbers each id when it first sees it. It holds the ids in memory and nothing gives them out.
 *
 * `showRawIds` shows the ids and audit labels themselves. It is for development alone, since they can be
 * personal data.
 */
export function createIdTags({ showRawIds = false }: { showRawIds?: boolean } = {}): IdTags {
  if (showRawIds) return (_of, id) => id;
  const seen = new Map<Tagged, Map<string, string>>();
  return (of, id, key = idKey(id)) => {
    let tags = seen.get(of);
    if (tags === undefined) {
      tags = new Map();
      seen.set(of, tags);
    }
    let tag = tags.get(key);
    if (tag === undefined) {
      tag = `‹${of} ${tags.size + 1}›`;
      tags.set(key, tag);
    }
    return tag;
  };
}

export interface InspectedIntent {
  auditLabel: string;
  /** Redacted overlay shape — field names/structure only, never values. */
  change: Redacted;
  createdAt: number;
  entityId: string; // parse-once-exempt: redacted inspection DTO over postMessage (display-only id)
  id: string;
  serverRevision?: number;
  status: string;
}

export interface InspectedConflict {
  entityId: string; // parse-once-exempt: redacted inspection DTO over postMessage (display-only id)
  expectedRevision: number;
  intentId: string; // parse-once-exempt: redacted inspection DTO over postMessage (display-only id)
  serverRevision: number;
}

/** Live per-subscription info the worker tracks for the registry (pre-redaction). */
export interface SubscriptionInfo {
  count: number | null;
  createdAt: number;
  lastChangeAt: number | null;
  params: unknown;
  projection: string;
  subscriptionId: string; // parse-once-exempt: worker-internal subscription handle (display-only id)
}

export interface InspectedSubscription {
  count: number | null;
  createdAt: number;
  lastChangeAt: number | null;
  params: Redacted;
  projection: string;
  subscriptionId: string; // parse-once-exempt: redacted inspection DTO over postMessage (display id)
}

export interface InspectionSnapshot {
  conflicts: ReadonlyArray<InspectedConflict>;
  intents: ReadonlyArray<InspectedIntent>;
  subscriptions: ReadonlyArray<InspectedSubscription>;
  traces: ReadonlyArray<TraceEvent>;
}

/** Build the redacted inspection snapshot from the worker's live state, with the session's `tagOf`. */
export function buildInspectionSnapshot<V extends object>(
  log: IntentLog<V>,
  subscriptions: ReadonlyArray<SubscriptionInfo>,
  traces: ReadonlyArray<TraceEvent>,
  tagOf: IdTags
): InspectionSnapshot {
  return {
    intents: log.intents.map((it) => ({
      id: tagOf('intent', it.id),
      entityId: tagOf('entity', it.entityId, rowKey(it.entityTable, it.entityId)),
      auditLabel: tagOf('label', it.auditLabel),
      status: it.status,
      createdAt: it.createdAt,
      ...(it.serverRevision === undefined ? {} : { serverRevision: it.serverRevision }),
      // Field names/structure only: every number and boolean is a user value here.
      change: redact(it.change, { booleans: 'tag', numbers: 'tag' }),
    })),
    conflicts: log.conflicts.map((c) => ({
      intentId: tagOf('intent', c.intentId),
      entityId: tagOf('entity', c.entityId, rowKey(c.entityTable, c.entityId)),
      expectedRevision: c.expectedRevision,
      serverRevision: c.serverRevision,
    })),
    subscriptions: subscriptions.map((s) => ({
      subscriptionId: tagOf('subscription', s.subscriptionId),
      projection: s.projection,
      params: redact(s.params),
      count: s.count,
      createdAt: s.createdAt,
      lastChangeAt: s.lastChangeAt,
    })),
    traces,
  };
}
