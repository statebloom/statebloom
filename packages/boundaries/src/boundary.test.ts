import { describe, expect, it } from 'vitest';
import { asEntityId, asIntentId } from '@statebloom/core';
import type {
  CommandDefinition,
  Intent,
  ProjectionDelta,
  ProjectionResult,
  ProjectionSource,
} from './index.js';

// These contracts are types only. The tests below prove they are *consumable* — a
// generic consumer drives an in-memory implementation with zero coupling to any engine
// (the encapsulation guarantee from the boundaries spec) — and that the discriminated
// unions narrow exhaustively.

interface Params {
  minUrgency: number;
}
interface Row {
  id: string;
  urgency: number;
}

/** An in-memory ProjectionSource — stands in for PGlite, a server shape, anything. */
function memorySource(all: Row[]): ProjectionSource<Params, Row> {
  return {
    async query({ minUrgency }) {
      const rows = all.filter((r) => r.urgency >= minUrgency);
      return { rows, start: 0, count: rows.length };
    },
    subscribe() {
      return () => {};
    },
  };
}

/** A consumer written against the interface — it cannot tell which engine backs it. */
async function firstId<P, R extends { id: string }>(
  source: ProjectionSource<P, R>,
  params: P
): Promise<string | undefined> {
  const result = await source.query(params);
  return result.rows[0]?.id;
}

describe('ProjectionSource contract', () => {
  it('is satisfiable by an in-memory engine and usable by a generic consumer', async () => {
    const source = memorySource([
      { id: 'a', urgency: 1 },
      { id: 'b', urgency: 9 },
    ]);
    const result: ProjectionResult<Row> = await source.query({ minUrgency: 5 });
    expect(result.count).toBe(1);
    expect(await firstId(source, { minUrgency: 0 })).toBe('a');
  });

  it('subscribe returns a callable Unsubscribe', () => {
    const unsub = memorySource([]).subscribe({ minUrgency: 0 }, () => {});
    expect(() => unsub()).not.toThrow();
  });
});

describe('ProjectionDelta', () => {
  // The renderer depends only on this union, so narrowing must be exhaustive.
  function rowCount(delta: ProjectionDelta<Row>): number {
    switch (delta.type) {
      case 'reset':
        return delta.result.rows.length;
      case 'window':
        return delta.rows.length;
      case 'patch':
        return delta.changes.length;
      case 'count':
        return delta.count;
      default: {
        const _exhaustive: never = delta;
        return _exhaustive;
      }
    }
  }

  it('narrows every variant', () => {
    expect(
      rowCount({ type: 'reset', result: { rows: [{ id: 'a', urgency: 1 }], start: 0, count: 1 } })
    ).toBe(1);
    expect(rowCount({ type: 'window', start: 0, rows: [] })).toBe(0);
    expect(rowCount({ type: 'patch', changes: [{ pos: 0, row: null }], count: 3 })).toBe(1);
    expect(rowCount({ type: 'count', count: 7 })).toBe(7);
  });
});

describe('Intent + CommandDefinition', () => {
  it('an Intent carries branded ids and a lifecycle status', () => {
    const intent: Intent<{ status: string }> = {
      id: asIntentId('intent_1'),
      entityTable: 'tasks',
      entityId: asEntityId('task_1'),
      change: { status: 'blocked' },
      expectedRevision: 3,
      auditLabel: 'task.status.blocked',
      status: 'queued',
      ts: 0,
    };
    expect(intent.status).toBe('queued');
  });

  it('a CommandDefinition emits an Intent from projection context, never the DOM', () => {
    const block: CommandDefinition<{ reason: string }> = {
      id: 'task.block',
      label: 'command.task.block',
      auditLabel: 'task.status.blocked',
      precondition: (ctx) => ctx.now >= 0,
      execute: (ctx) => ({
        id: asIntentId(`intent_${ctx.now}`),
        entityTable: 'tasks',
        entityId: ctx.target.id,
        change: { status: 'blocked', reason: ctx.params.reason },
        expectedRevision: ctx.target.revision,
        auditLabel: 'task.status.blocked',
        status: 'queued',
        ts: ctx.now,
      }),
    };
    const intent = block.execute({
      now: 5,
      target: { id: asEntityId('task_1'), revision: 2 },
      params: { reason: 'waiting on api' },
    });
    expect(intent && intent.entityId).toBe('task_1');
  });
});
