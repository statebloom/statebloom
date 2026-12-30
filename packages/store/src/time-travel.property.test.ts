// Property-based generalization of time-travel.test.ts. time-travel.test.ts checks
// `projectionAtStep`/`logAtStep`/`stepCount` against one hand-built four-intent log; this file
// drives the same mechanism over arbitrary generated intent-log histories, including conflicts,
// plain rejects, and requeues, not just a clean submit-then-ack chain. It reuses the
// `IntentLog`-building pattern of `intent/machine.test.ts`'s `collectGarbage — handoff invariant`
// property: reachable logs built by replaying the real pure transitions, not a hand-rolled
// log-shape generator.
import { describe, expect, it } from 'vitest';
import fc from 'fast-check';
import { asEntityId, asIntentId, type IntentId } from '@statebloom/core';
import {
  applyServerResult,
  abandonIntent,
  appendIntent,
  createLog,
  project,
  requeue,
  submit,
  syncBase,
  type IntentLog,
} from './intent/machine.js';
import { logAtStep, projectionAtStep, stepCount } from './time-travel.js';

interface Task {
  status: string;
}

const A = asEntityId('A');
const B = asEntityId('B');

// Mirrors machine.test.ts's `collectGarbage — handoff invariant` Action/buildLog shape, extended
// with `requeue` (pending to queued, the offline-retry path) so generated sequences cover
// conflicts, rejects, and requeues.
type Action =
  | { readonly entity: 'A' | 'B'; readonly kind: 'create'; readonly status: string }
  | { readonly entity: 'A' | 'B'; readonly kind: 'submit' }
  | { readonly entity: 'A' | 'B'; readonly kind: 'requeue' }
  | { readonly entity: 'A' | 'B'; readonly kind: 'ack'; readonly serverRevision: number }
  | { readonly entity: 'A' | 'B'; readonly kind: 'reject' }
  | { readonly entity: 'A' | 'B'; readonly kind: 'conflict'; readonly serverRevision: number }
  | { readonly entity: 'A' | 'B'; readonly kind: 'cancel' }
  | { readonly entity: 'A' | 'B'; readonly kind: 'sync'; readonly revision: number };

const actionArb: fc.Arbitrary<Action> = fc.oneof(
  fc.record({
    kind: fc.constant('create' as const),
    entity: fc.constantFrom('A', 'B'),
    status: fc.string({ minLength: 1, maxLength: 5 }),
  }),
  fc.record({ kind: fc.constant('submit' as const), entity: fc.constantFrom('A', 'B') }),
  fc.record({ kind: fc.constant('requeue' as const), entity: fc.constantFrom('A', 'B') }),
  fc.record({
    kind: fc.constant('ack' as const),
    entity: fc.constantFrom('A', 'B'),
    serverRevision: fc.integer({ min: 1, max: 6 }),
  }),
  fc.record({ kind: fc.constant('reject' as const), entity: fc.constantFrom('A', 'B') }),
  fc.record({
    kind: fc.constant('conflict' as const),
    entity: fc.constantFrom('A', 'B'),
    serverRevision: fc.integer({ min: 1, max: 6 }),
  }),
  fc.record({ kind: fc.constant('cancel' as const), entity: fc.constantFrom('A', 'B') }),
  fc.record({
    kind: fc.constant('sync' as const),
    entity: fc.constantFrom('A', 'B'),
    revision: fc.integer({ min: 1, max: 6 }),
  })
);

/** Builds a reachable log by replaying `actions` through the real pure transitions, tracking the
 * most-recently-created intent id per entity (same convention as machine.test.ts) so
 * submit/requeue/ack/reject/cancel act on a live id. */
function buildLog(actions: ReadonlyArray<Action>): IntentLog<Task> {
  let log = createLog<Task>({
    tasks: {
      A: { value: { status: 'base' }, revision: 1 },
      B: { value: { status: 'base' }, revision: 1 },
    },
  });
  const current = new Map<'A' | 'B', IntentId>();
  let seq = 0;
  for (const action of actions) {
    const entityId = asEntityId(action.entity);
    switch (action.kind) {
      case 'create': {
        const id = asIntentId(`gen-${seq++}`);
        log = appendIntent(log, {
          id,
          entityTable: 'tasks',
          entityId,
          change: { status: action.status },
          op: 'update',
          expectedRevision: 1,
          auditLabel: 'x',
          createdAt: seq,
        });
        current.set(action.entity, id);
        break;
      }
      case 'submit': {
        const id = current.get(action.entity);
        if (id) log = submit(log, id);
        break;
      }
      case 'requeue': {
        const id = current.get(action.entity);
        if (id) log = requeue(log, id);
        break;
      }
      case 'ack': {
        const id = current.get(action.entity);
        if (id)
          log = applyServerResult(log, id, {
            kind: 'ack',
            serverRevision: action.serverRevision,
            rebaseSiblings: true,
          });
        break;
      }
      case 'reject': {
        const id = current.get(action.entity);
        if (id) log = applyServerResult(log, id, { kind: 'reject' });
        break;
      }
      case 'conflict': {
        const id = current.get(action.entity);
        if (id)
          log = applyServerResult(log, id, {
            kind: 'conflict',
            serverRevision: action.serverRevision,
            serverValue: { status: 'srv' },
          });
        break;
      }
      case 'cancel': {
        const id = current.get(action.entity);
        if (id) log = abandonIntent(log, id);
        break;
      }
      case 'sync': {
        log = syncBase(
          log,
          'tasks',
          entityId,
          { status: `synced-${action.revision}` },
          action.revision
        );
        break;
      }
    }
  }
  return log;
}

const actionsArb = fc.array(actionArb, { minLength: 0, maxLength: 40 });

describe('property: projectionAtStep replay consistency, over arbitrary intent-log histories', () => {
  it('projectionAtStep(log, table, e, k) always equals project(logAtStep(log, k), table, e), for every valid step of an arbitrary generated log', () => {
    fc.assert(
      fc.property(actionsArb, (actions) => {
        const log = buildLog(actions);
        const total = stepCount(log);
        for (let step = 0; step <= total; step++) {
          expect(projectionAtStep(log, 'tasks', A, step)).toEqual(
            project(logAtStep(log, step), 'tasks', A)
          );
          expect(projectionAtStep(log, 'tasks', B, step)).toEqual(
            project(logAtStep(log, step), 'tasks', B)
          );
        }
      }),
      { numRuns: 100 }
    );
  });

  it('step 0 is always the pure base projection (no intents applied), for any generated log', () => {
    fc.assert(
      fc.property(actionsArb, (actions) => {
        const log = buildLog(actions);
        const baseOnly: IntentLog<Task> = {
          base: log.base,
          intents: [],
          conflicts: log.conflicts,
          rejects: log.rejects,
        };
        expect(projectionAtStep(log, 'tasks', A, 0)).toEqual(project(baseOnly, 'tasks', A));
        expect(projectionAtStep(log, 'tasks', B, 0)).toEqual(project(baseOnly, 'tasks', B));
      }),
      { numRuns: 100 }
    );
  });

  it('the final step always equals the ordinary (untruncated) projection, for any generated log', () => {
    fc.assert(
      fc.property(actionsArb, (actions) => {
        const log = buildLog(actions);
        const total = stepCount(log);
        expect(projectionAtStep(log, 'tasks', A, total)).toEqual(project(log, 'tasks', A));
        expect(projectionAtStep(log, 'tasks', B, total)).toEqual(project(log, 'tasks', B));
      }),
      { numRuns: 100 }
    );
  });

  it('out-of-range steps clamp to the nearest valid boundary, matching logAtStep/projectionAtStep at that boundary', () => {
    fc.assert(
      fc.property(
        actionsArb,
        fc.integer({ min: -1000, max: -1 }),
        fc.integer({ min: 1000, max: 5000 }),
        (actions, negativeStep, tooLargeStep) => {
          const log = buildLog(actions);
          const total = stepCount(log);
          expect(projectionAtStep(log, 'tasks', A, negativeStep)).toEqual(
            projectionAtStep(log, 'tasks', A, 0)
          );
          expect(projectionAtStep(log, 'tasks', A, total + tooLargeStep)).toEqual(
            projectionAtStep(log, 'tasks', A, total)
          );
        }
      ),
      { numRuns: 60 }
    );
  });

  it('logAtStep truncation is monotonic: step k+1 always extends step k by exactly the intent at position k, and never mutates the source log', () => {
    fc.assert(
      fc.property(actionsArb, (actions) => {
        const log = buildLog(actions);
        const before = log.intents.length;
        const total = stepCount(log);
        for (let step = 0; step < total; step++) {
          const at = logAtStep(log, step);
          const next = logAtStep(log, step + 1);
          expect(next.intents).toEqual([...at.intents, log.intents[step]]);
          // base/conflicts/rejects are shared references; logAtStep only truncates intents.
          expect(at.base).toBe(log.base);
          expect(at.conflicts).toBe(log.conflicts);
          expect(at.rejects).toBe(log.rejects);
        }
        expect(log.intents.length).toBe(before); // buildLog's source log itself is never mutated
      }),
      { numRuns: 100 }
    );
  });
});
