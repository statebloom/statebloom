// Time-travel is "slice the append-only intent log, re-run the existing pure `project()`
// reconciliation." These tests check that the stepping utility composes correctly with `project`
// at every step of a hand-built log, from empty (step 0, pure base) through fully applied (the
// last intent).
import { describe, expect, it } from 'vitest';
import { asEntityId, asIntentId } from '@statebloom/core';
import {
  applyServerResult,
  appendIntent,
  createLog,
  project,
  submit,
  type IntentLog,
} from './intent/machine.js';
import { logAtStep, projectionAtStep, stepCount } from './time-travel.js';

interface Task {
  status: string;
}

const A = asEntityId('A');

function buildLog(): IntentLog<Task> {
  let log = createLog<Task>({ tasks: { A: { value: { status: 'todo' }, revision: 1 } } });

  log = appendIntent(log, {
    id: asIntentId('i1'),
    entityTable: 'tasks',
    entityId: A,
    change: { status: 'in-progress' },
    op: 'update',
    expectedRevision: 1,
    auditLabel: 'task.status.set',
    createdAt: 1,
  });
  log = submit(log, asIntentId('i1'));
  // Each write settles before the next is made: a write to an entity with another in flight is
  // held, and a later queued write to the same fields supersedes it, so each step is acked.
  log = applyServerResult(log, asIntentId('i1'), {
    type: 'ack',
    serverRevision: 2,
    rebaseSiblings: true,
  });

  log = appendIntent(log, {
    id: asIntentId('i2'),
    entityTable: 'tasks',
    entityId: A,
    change: { status: 'blocked' },
    op: 'update',
    expectedRevision: 1,
    auditLabel: 'task.status.set',
    createdAt: 2,
  });
  log = submit(log, asIntentId('i2'));
  log = applyServerResult(log, asIntentId('i2'), {
    type: 'ack',
    serverRevision: 3,
    rebaseSiblings: true,
  });

  log = appendIntent(log, {
    id: asIntentId('i3'),
    entityTable: 'tasks',
    entityId: A,
    change: { status: 'in-review' },
    op: 'update',
    expectedRevision: 1,
    auditLabel: 'task.status.set',
    createdAt: 3,
  });
  log = submit(log, asIntentId('i3'));
  log = applyServerResult(log, asIntentId('i3'), {
    type: 'ack',
    serverRevision: 4,
    rebaseSiblings: true,
  });

  log = appendIntent(log, {
    id: asIntentId('i4'),
    entityTable: 'tasks',
    entityId: A,
    change: { status: 'done' },
    op: 'update',
    expectedRevision: 1,
    auditLabel: 'task.status.set',
    createdAt: 4,
  });
  log = submit(log, asIntentId('i4'));

  return log;
}

describe('stepCount', () => {
  it('reports the total number of recorded intents', () => {
    expect(stepCount(buildLog())).toBe(4);
    expect(stepCount(createLog<Task>())).toBe(0);
  });
});

describe('logAtStep', () => {
  it('truncates intents to the first `step` entries, leaving base/conflicts untouched', () => {
    const log = buildLog();

    expect(logAtStep(log, 2).intents).toHaveLength(2);
    expect(logAtStep(log, 2).intents).toEqual(log.intents.slice(0, 2));
    expect(logAtStep(log, 2).base).toBe(log.base);
    expect(logAtStep(log, 2).conflicts).toBe(log.conflicts);
  });

  it('clamps a negative step to 0 and an over-long step to the full length', () => {
    const log = buildLog();

    expect(logAtStep(log, -5).intents).toEqual([]);
    expect(logAtStep(log, 999).intents).toEqual(log.intents);
  });

  it('is pure — the input log is never mutated', () => {
    const log = buildLog();
    const before = log.intents.length;
    logAtStep(log, 1);
    expect(log.intents.length).toBe(before);
  });
});

describe('project(logAtStep(log, k), entityTable, entityId) — time travel over the intent log', () => {
  it('reconstructs the correct projected value at every step from 0 through the full length', () => {
    const log = buildLog();
    const total = stepCount(log);
    expect(total).toBe(4);

    const observed: Array<{ optimistic: boolean; status: string } | undefined> = [];
    for (let step = 0; step <= total; step++) {
      const projected = project(logAtStep(log, step), 'tasks', A);
      observed.push(
        projected === undefined
          ? undefined
          : { status: projected.value.status, optimistic: projected.optimistic }
      );
    }

    expect(observed).toEqual([
      { status: 'todo', optimistic: false }, // step 0: base only, nothing applied yet
      { status: 'in-progress', optimistic: true }, // step 1: i1 applied
      { status: 'blocked', optimistic: true }, // step 2: i2 applied
      { status: 'in-review', optimistic: true }, // step 3: i3 applied
      { status: 'done', optimistic: true }, // step 4: i4 applied (full log)
    ]);

    // Stepping is non-destructive and repeatable: re-running an earlier step gives the same answer.
    expect(project(logAtStep(log, 2), 'tasks', A)?.value.status).toBe('blocked');
  });

  it('returns undefined for an entity that is wholly unknown at a given step', () => {
    const log = buildLog();
    const unknown = asEntityId('does-not-exist');
    expect(project(logAtStep(log, 0), 'tasks', unknown)).toBeUndefined();
    expect(project(logAtStep(log, 4), 'tasks', unknown)).toBeUndefined();
  });
});

describe('projectionAtStep — logAtStep + project composed in one call', () => {
  it('matches calling logAtStep then project separately, at every step', () => {
    const log = buildLog();
    for (let step = 0; step <= stepCount(log); step++) {
      expect(projectionAtStep(log, 'tasks', A, step)).toEqual(
        project(logAtStep(log, step), 'tasks', A)
      );
    }
  });
});
