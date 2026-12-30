// Seed data for the devtools demo: a small, hand-built `IntentLog` over two demo tasks, not a real
// synced store. The demo shows the devtools UI, not live sync. Two entities and four sequential
// intents are enough to show both time-travel (stepping through history) and the projection
// inspector (multiple tracked entities at once) without a real backend.
import { asEntityId, asIntentId } from '@statebloom/core';
import { createIntent, createLog, submit, type IntentLog } from '@statebloom/store';

export interface DemoTask {
  readonly status: string;
  readonly title: string;
}

export const TASK_A = asEntityId('demo-task-a');
export const TASK_B = asEntityId('demo-task-b');

/** The two entities the panel tracks and lists, in display order. */
export const TRACKED_ENTITIES = [TASK_A, TASK_B] as const;

/**
 * Build a fresh demo log: two base rows, then four intents appended in `createdAt` order —
 *   1. A → in-progress   2. B → in-progress   3. A → blocked   4. B → done
 * At step 0 both tasks read their base ("todo"); by step 4 both reflect their latest intent. The
 * intermediate steps interleave the two entities so the inspector visibly shows one entity ahead of
 * the other while stepping, rather than two independent counters.
 */
export function buildDemoLog(): IntentLog<DemoTask> {
  let log = createLog<DemoTask>({
    tasks: {
      [TASK_A]: { value: { title: 'Write the POC', status: 'todo' }, revision: 1 },
      [TASK_B]: { value: { title: 'Ship the demo', status: 'todo' }, revision: 1 },
    },
  });

  log = submit(
    createIntent(log, {
      id: asIntentId('intent-1'),
      entityTable: 'tasks',
      entityId: TASK_A,
      change: { status: 'in-progress' },
      op: 'update',
      expectedRevision: 1,
      auditLabel: 'task.status.set',
      createdAt: 1,
    }),
    asIntentId('intent-1')
  );

  log = submit(
    createIntent(log, {
      id: asIntentId('intent-2'),
      entityTable: 'tasks',
      entityId: TASK_B,
      change: { status: 'in-progress' },
      op: 'update',
      expectedRevision: 1,
      auditLabel: 'task.status.set',
      createdAt: 2,
    }),
    asIntentId('intent-2')
  );

  log = submit(
    createIntent(log, {
      id: asIntentId('intent-3'),
      entityTable: 'tasks',
      entityId: TASK_A,
      change: { status: 'blocked' },
      op: 'update',
      expectedRevision: 1,
      auditLabel: 'task.status.set',
      createdAt: 3,
    }),
    asIntentId('intent-3')
  );

  log = submit(
    createIntent(log, {
      id: asIntentId('intent-4'),
      entityTable: 'tasks',
      entityId: TASK_B,
      change: { status: 'done' },
      op: 'update',
      expectedRevision: 1,
      auditLabel: 'task.status.set',
      createdAt: 4,
    }),
    asIntentId('intent-4')
  );

  return log;
}
