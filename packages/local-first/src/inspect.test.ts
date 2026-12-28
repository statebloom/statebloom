import { describe, expect, it } from 'vitest';
import { asEntityId, asIntentId } from '@statebloom/core';
import { createIntent, createLog } from './intent/machine.js';
import { buildInspectionSnapshot, type SubscriptionInfo } from './inspect.js';

const E = asEntityId('11111111-1111-1111-1111-111111111111');

describe('buildInspectionSnapshot', () => {
  it('maps intents, redacting the change payload but keeping identifiers', () => {
    const log = createIntent(createLog<Record<string, unknown>>(), {
      id: asIntentId('intent-1'),
      entityTable: 'tasks',
      entityId: E,
      change: { title: 'Secret roadmap title' },
      expectedRevision: 0,
      auditLabel: 'task.title.update',
      ts: 5,
    });
    const snap = buildInspectionSnapshot(log, [], []);
    const [intent] = snap.intents;
    expect(intent?.id).toBe('intent-1');
    expect(intent?.entityId).toBe(E);
    expect(intent?.auditLabel).toBe('task.title.update');
    expect(intent?.status).toBe('queued');
    expect(JSON.stringify(intent?.change)).not.toContain('Secret roadmap title');
  });

  it('keeps no number or string from an intent change, but keeps numeric params', () => {
    const log = createIntent(createLog<Record<string, unknown>>(), {
      id: asIntentId('intent-2'),
      entityTable: 'tasks',
      entityId: E,
      change: { salary: 185_000, phone: 4_155_550_142, dob: [1990, 4, 17], name: 'Ada' },
      expectedRevision: 0,
      auditLabel: 'person.update',
      ts: 6,
    });
    const subs: SubscriptionInfo[] = [
      {
        subscriptionId: 's2',
        projection: 'people',
        params: { start: 100, end: 150 },
        count: 1,
        createdAt: 1,
        lastChangeAt: 2,
      },
    ];
    const snap = buildInspectionSnapshot(log, subs, []);
    expect(JSON.stringify(snap.intents[0]?.change)).not.toMatch(/185000|4155550142|1990|Ada/);
    expect(snap.subscriptions[0]?.params).toEqual({ start: 100, end: 150 });
  });

  it('shows the same change whichever way its booleans are set, but keeps boolean params', () => {
    const inspect = (flag: boolean) => {
      const change = { consent: flag, nested: { flags: [flag, { deep: flag }] }, note: null };
      const log = createIntent(createLog<Record<string, unknown>>(), {
        id: asIntentId('intent-3'),
        entityTable: 'tasks',
        entityId: E,
        change,
        expectedRevision: 0,
        auditLabel: 'person.update',
        ts: 7,
      });
      const subscription: SubscriptionInfo = {
        subscriptionId: 's3',
        projection: 'people',
        params: { archived: flag },
        count: 1,
        createdAt: 1,
        lastChangeAt: 2,
      };
      const snap = buildInspectionSnapshot(log, [subscription], []);
      expect(change.consent).toBe(flag); // the write itself is not altered
      expect(snap.subscriptions[0]?.params).toEqual({ archived: flag });
      return snap.intents;
    };
    expect(inspect(true)).toEqual(inspect(false));
    expect(inspect(true)[0]?.change).toEqual({
      consent: '‹bool›',
      nested: { flags: ['‹bool›', { deep: '‹bool›' }] },
      note: null,
    });
  });

  it('redacts subscription params and passes traces through', () => {
    const subs: SubscriptionInfo[] = [
      {
        subscriptionId: 's1',
        projection: 'my-work',
        params: { workspaceId: 'ws', ownerName: 'Ada' },
        count: 12,
        createdAt: 1,
        lastChangeAt: 2,
      },
    ];
    const traces = [
      {
        t: 0,
        boundary: 'projection',
        op: 'query',
        params: {} as never,
        durationMs: 4,
        ok: true as const,
        traceId: 't1',
        spanId: 's1',
      },
    ];
    const snap = buildInspectionSnapshot(createLog(), subs, traces);
    expect(snap.subscriptions[0]?.projection).toBe('my-work');
    expect(snap.subscriptions[0]?.count).toBe(12);
    expect(JSON.stringify(snap.subscriptions[0]?.params)).not.toContain('Ada');
    expect(snap.traces).toHaveLength(1);
  });

  it('keeps a phone number, account number and email out of the snapshot, as values or keys', () => {
    const personal = {
      start: 4_155_551_234,
      account: 12_345_678_901,
      'bob@example.com': true,
      nested: { '4155551234': { '12345678901': 'x' }, 'bob@example.com': [4_155_551_234] },
    };
    const log = createLog();
    const snap = buildInspectionSnapshot(
      { ...log, intents: log.intents.map((it) => ({ ...it, change: personal })) },
      [
        {
          subscriptionId: 's1',
          projection: 'my-work',
          params: personal,
          count: 0,
          createdAt: 0,
          lastChangeAt: null,
        },
      ],
      []
    );
    expect(JSON.stringify(snap)).not.toMatch(/4155551234|12345678901|bob@example\.com/);
  });
});
