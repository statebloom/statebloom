// Tests for the conflict resolution surface. Drives a real conflict through the machine (stale
// expectedRevision, invariant I4) and asserts the resolver reports only the diverging fields, the
// revision gap, and a ConflictError carrying the causal revisions.

import { describe, expect, it } from 'vitest';
import { asEntityId, asIntentId } from '@statebloom/core';
import {
  applyServerResult,
  createIntent,
  createLog,
  submit,
  type IntentConflict,
} from './machine.js';
import { hasConflict, listConflicts, resolveConflict } from './conflict.js';

interface Task {
  status: string;
  title: string;
}

const A = asEntityId('A');

// Produce a recorded conflict by submitting an intent against a base the server has moved past.
function conflictFrom(
  change: Partial<Task>,
  serverValue: Task,
  serverRevision: number
): IntentConflict<Task> {
  let log = createLog<Task>({
    tasks: { A: { value: { status: 'todo', title: 'A' }, revision: 1 } },
  });
  log = createIntent(log, {
    id: asIntentId('i1'),
    entityTable: 'tasks',
    entityId: A,
    change,
    op: 'update',
    expectedRevision: 1,
    auditLabel: 'task.edit',
    createdAt: 1,
  });
  log = submit(log, asIntentId('i1'));
  log = applyServerResult(log, asIntentId('i1'), {
    type: 'conflict',
    currentRevision: serverRevision,
    currentValue: serverValue,
  });
  const recorded = log.conflicts[0];
  if (recorded === undefined) throw new Error('expected a recorded conflict');
  return recorded;
}

describe('listConflicts', () => {
  it('lists every conflict when one persisted snapshot holds no value', () => {
    const good = conflictFrom({ status: 'blocked' }, { status: 'active', title: 'A' }, 2);
    for (const serverValue of [null, undefined]) {
      const bad = { ...good, intentId: asIntentId('i2'), serverValue: serverValue as never };
      const log = { base: new Map(), intents: [], rejects: [], conflicts: [good, bad] };
      expect(listConflicts<Task>(log).map((c) => c.fields)).toEqual([
        [{ field: 'status', attempted: 'blocked', current: 'active' }],
        [{ field: 'status', attempted: 'blocked', current: undefined }],
      ]);
    }
  });
});

describe('resolveConflict', () => {
  it('reports only fields whose attempted value diverges from the server', () => {
    // status diverges (blocked vs active); title is unchanged from the server's 'A'.
    const conflict = conflictFrom(
      { status: 'blocked', title: 'A' },
      { status: 'active', title: 'A' },
      2
    );
    const res = resolveConflict(conflict);
    expect(res.fields).toEqual([{ field: 'status', attempted: 'blocked', current: 'active' }]);
  });

  it('computes the revision gap between the intent base and the server', () => {
    const conflict = conflictFrom({ status: 'blocked' }, { status: 'active', title: 'A' }, 5);
    const res = resolveConflict(conflict);
    expect(res.revisionGap).toBe(4); // serverRevision 5 − expectedRevision 1
    expect(res.expectedRevision).toBe(1);
    expect(res.serverRevision).toBe(5);
  });

  it('surfaces a ConflictError carrying the causal revisions (taxonomy)', () => {
    const conflict = conflictFrom({ status: 'blocked' }, { status: 'active', title: 'A' }, 3);
    const res = resolveConflict(conflict);
    expect(res.error.kind).toBe('conflict');
    expect(res.error.entityId).toBe(A);
    expect(res.error.expectedRevision).toBe(1);
    expect(res.error.actualRevision).toBe(3);
  });

  it('reports an empty field set when the change matches the server (no real divergence)', () => {
    const conflict = conflictFrom({ status: 'active' }, { status: 'active', title: 'A' }, 2);
    expect(resolveConflict(conflict).fields).toEqual([]);
  });

  it('compares arrays and objects by what they hold, whatever the order of their keys', () => {
    interface Doc {
      meta: unknown;
    }
    const differs = (attempted: unknown, current: unknown): boolean =>
      resolveConflict<Doc>({
        change: { meta: attempted },
        entityId: A,
        entityTable: 'tasks',
        expectedRevision: 1,
        intentId: asIntentId('i1'),
        op: 'update',
        serverRevision: 2,
        serverValue: { meta: current },
      }).fields.length > 0;

    expect(differs(['a', { b: [1, null] }], ['a', { b: [1, null] }])).toBe(false);
    expect(differs({ x: 1, y: { p: 1, q: [] } }, { y: { q: [], p: 1 }, x: 1 })).toBe(false);

    expect(differs(['a', 'b'], ['b', 'a'])).toBe(true);
    expect(differs(['a'], ['a', 'b'])).toBe(true);
    expect(differs({ x: { y: 1 } }, { x: { y: 2 } })).toBe(true);
    expect(differs({ x: 1 }, { x: 1, y: 2 })).toBe(true);
    expect(differs({ x: 1, y: 2 }, { x: 1, z: 2 })).toBe(true);
    expect(differs([], {})).toBe(true);
    expect(differs({}, null)).toBe(true);
    expect(differs(['1'], [1])).toBe(true);
  });
});

describe('listConflicts / hasConflict', () => {
  it('lists every recorded conflict and answers per-entity presence', () => {
    let log = createLog<Task>({
      tasks: { A: { value: { status: 'todo', title: 'A' }, revision: 1 } },
    });
    log = createIntent(log, {
      id: asIntentId('i1'),
      entityTable: 'tasks',
      entityId: A,
      change: { status: 'blocked' },
      op: 'update',
      expectedRevision: 1,
      auditLabel: 'x',
      createdAt: 1,
    });
    log = submit(log, asIntentId('i1'));
    log = applyServerResult(log, asIntentId('i1'), {
      type: 'conflict',
      currentRevision: 2,
      currentValue: { status: 'active', title: 'A' },
    });

    expect(hasConflict(log, 'tasks', A)).toBe(true);
    expect(hasConflict(log, 'tasks', asEntityId('Z'))).toBe(false);
    const all = listConflicts(log);
    expect(all).toHaveLength(1);
    expect(all[0]?.fields[0]?.field).toBe('status');
  });
});
