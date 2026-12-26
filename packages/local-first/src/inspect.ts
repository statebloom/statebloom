// The dev-inspection snapshot: one immutable, redacted value pulled from the worker over the
// `inspect` protocol channel. Raw intent `change` payloads and projection params are redacted here
// (PII never crosses); identifiers (entity ids, audit labels, projection names, statuses,
// revisions, counts, durations) stay readable so the dev inspector is useful. Pure and headless.
import { redact, type Redacted, type TraceEvent } from '@statebloom/observe';
import type { IntentLog } from './intent/machine.js';

export interface InspectedIntent {
  auditLabel: string;
  /** Redacted overlay shape — field names/structure only, never values. */
  change: Redacted;
  entityId: string; // parse-once-exempt: redacted inspection DTO over postMessage (display-only id)
  id: string;
  serverRevision?: number;
  status: string;
  ts: number;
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

/** Build the redacted inspection snapshot from the worker's live state. Pure. */
export function buildInspectionSnapshot<V extends object>(
  log: IntentLog<V>,
  subscriptions: ReadonlyArray<SubscriptionInfo>,
  traces: ReadonlyArray<TraceEvent>
): InspectionSnapshot {
  return {
    intents: log.intents.map((it) => ({
      id: it.id,
      entityId: it.entityId,
      auditLabel: it.auditLabel,
      status: it.status,
      ts: it.ts,
      ...(it.serverRevision === undefined ? {} : { serverRevision: it.serverRevision }),
      // Field names/structure only: numbers and booleans are user values too. Params keep them.
      change: redact(it.change, { booleans: 'tag', numbers: 'tag' }),
    })),
    conflicts: log.conflicts.map((c) => ({
      intentId: c.intentId,
      entityId: c.entityId,
      expectedRevision: c.expectedRevision,
      serverRevision: c.serverRevision,
    })),
    subscriptions: subscriptions.map((s) => ({
      subscriptionId: s.subscriptionId,
      projection: s.projection,
      params: redact(s.params),
      count: s.count,
      createdAt: s.createdAt,
      lastChangeAt: s.lastChangeAt,
    })),
    traces,
  };
}
