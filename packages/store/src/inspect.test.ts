import { describe, expect, it } from 'vitest';
import { asEntityId, asIntentId } from '@statebloom/core';
import { appendIntent, createLog } from './intent/machine.js';
import { buildInspectionSnapshot, createIdTags, type SubscriptionInfo } from './inspect.js';

const E = asEntityId('11111111-1111-1111-1111-111111111111');

describe('buildInspectionSnapshot', () => {
  it('maps intents, redacting the change payload and tagging identifiers', () => {
    const log = appendIntent(createLog<Record<string, unknown>>(), {
      id: asIntentId('intent-1'),
      entityTable: 'tasks',
      entityId: E,
      change: { title: 'Secret roadmap title' },
      op: 'create',
      expectedRevision: 0,
      auditLabel: 'task.title.update',
      createdAt: 5,
    });
    const snap = buildInspectionSnapshot(log, [], [], createIdTags());
    const [intent] = snap.intents;
    expect(intent?.id).toBe('‹intent 1›');
    expect(intent?.entityId).toBe('‹entity 1›');
    expect(intent?.auditLabel).toBe('‹label 1›');
    expect(intent?.status).toBe('queued');
    expect(JSON.stringify(intent?.change)).not.toContain('Secret roadmap title');
  });

  it('keeps no number or string from an intent change, but keeps numeric params', () => {
    const log = appendIntent(createLog<Record<string, unknown>>(), {
      id: asIntentId('intent-2'),
      entityTable: 'tasks',
      entityId: E,
      change: { salary: 185_000, phone: 4_155_550_142, dob: [1990, 4, 17], name: 'Ada' },
      op: 'create',
      expectedRevision: 0,
      auditLabel: 'person.update',
      createdAt: 6,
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
    const snap = buildInspectionSnapshot(log, subs, [], createIdTags());
    expect(JSON.stringify(snap.intents[0]?.change)).not.toMatch(/185000|4155550142|1990|Ada/);
    expect(snap.subscriptions[0]?.params).toEqual({ start: 100, end: 150 });
  });

  it('shows the same change whichever way its booleans are set, but keeps boolean params', () => {
    const inspect = (flag: boolean) => {
      const change = { consent: flag, nested: { flags: [flag, { deep: flag }] }, note: null };
      const log = appendIntent(createLog<Record<string, unknown>>(), {
        id: asIntentId('intent-3'),
        entityTable: 'tasks',
        entityId: E,
        change,
        op: 'create',
        expectedRevision: 0,
        auditLabel: 'person.update',
        createdAt: 7,
      });
      const subscription: SubscriptionInfo = {
        subscriptionId: 's3',
        projection: 'people',
        params: { archived: flag },
        count: 1,
        createdAt: 1,
        lastChangeAt: 2,
      };
      const snap = buildInspectionSnapshot(log, [subscription], [], createIdTags());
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
    const snap = buildInspectionSnapshot(createLog(), subs, traces, createIdTags());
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
      [],
      createIdTags()
    );
    expect(JSON.stringify(snap)).not.toMatch(/4155551234|12345678901|bob@example\.com/);
  });
});

describe('the tags of a session', () => {
  const write = (id: string, entityTable: string, entityId: string, createdAt: number) => ({
    id: asIntentId(id),
    entityTable,
    entityId: asEntityId(entityId),
    change: { title: id },
    op: 'update' as const,
    expectedRevision: 1,
    auditLabel: 'task.edit',
    createdAt,
  });
  const logOf = (...writes: ReturnType<typeof write>[]) =>
    writes.reduce(appendIntent<Record<string, unknown>>, createLog<Record<string, unknown>>());
  const upper = E.toUpperCase().replace('1111', 'ABCD');

  it('tell one entity from another, in every snapshot', () => {
    const tags = createIdTags();
    const entities = (log: ReturnType<typeof logOf>) =>
      buildInspectionSnapshot(log, [], [], tags).intents.map((it) => it.entityId);
    const [first, other, note, again] = [
      write('i1', 'tasks', upper, 1),
      write('i2', 'tasks', E, 2),
      write('i3', 'notes', E, 3),
      { ...write('i4', 'tasks', upper.toLowerCase(), 4), auditLabel: 'task.note' },
    ];
    expect(entities(logOf(first, other, note, again))).toEqual([
      '‹entity 1›',
      '‹entity 2›',
      '‹entity 3›',
      '‹entity 1›',
    ]);
    // The first writes have left the log.
    expect(entities(logOf(note, again))).toEqual(['‹entity 3›', '‹entity 1›']);
  });

  it('name a conflict as they name its write', () => {
    const log = logOf(write('i1', 'tasks', E, 1), write('i2', 'tasks', upper, 2));
    const conflict = {
      intentId: asIntentId('i2'),
      entityTable: 'tasks',
      entityId: asEntityId(upper),
      change: {},
      op: 'update' as const,
      expectedRevision: 1,
      serverRevision: 2,
      serverValue: {},
    };
    const snap = buildInspectionSnapshot({ ...log, conflicts: [conflict] }, [], [], createIdTags());
    expect(snap.conflicts[0]).toMatchObject({ entityId: '‹entity 2›', intentId: '‹intent 2›' });
  });

  it('give way to the raw ids with the development switch, and to nothing else', () => {
    const log = logOf(write('i1', 'tasks', E, 1));
    const subscription: SubscriptionInfo = {
      subscriptionId: 's1',
      projection: 'tasks',
      params: { owner: 'Ada' },
      count: 1,
      createdAt: 1,
      lastChangeAt: null,
    };
    const raw = createIdTags({ showRawIds: true });
    const snap = buildInspectionSnapshot(log, [subscription], [], raw);
    expect(snap.intents[0]).toMatchObject({ auditLabel: 'task.edit', entityId: E, id: 'i1' });
    expect(snap.intents[0]?.change).toEqual({ title: '‹str›' });
    expect(snap.subscriptions[0]).toMatchObject({
      params: { owner: '‹str›' },
      subscriptionId: 's1',
    });
  });
});
