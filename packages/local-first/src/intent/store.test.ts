// Unit tests for the pure row mappers: `intentFromRow`/`conflictFromRow` contain the Zod parse +
// brand + camelCase mapping `loadIntents`/`loadConflicts` drive against a real PGlite engine.
// These call the pure functions directly with plain row objects; no engine needed.

import { describe, expect, it } from 'vitest';
import { intentFromRow, conflictFromRow, loadIntents, rejectFromRow } from './store.js';

const ENTITY = '11111111-1111-4111-8111-111111111111';
const ID1 = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';

function validRow(over: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    id: ID1,
    entity_table: 'tasks',
    entity_id: ENTITY,
    // Required by the row contract, so a row that lost its workspace attribution fails the parse
    // rather than rehydrating unattributed.
    workspace_id: '22222222-2222-4222-8222-222222222222',
    change: { status: 'blocked' },
    expected_revision: 1,
    audit_label: 'task.status.update',
    status: 'queued',
    server_revision: null,
    // Every real SELECT against `intents` names this column explicitly, so a real row always
    // carries the key even when unconflicted; only its value is absent (null). Zod requires a
    // required `z.nullable(z.unknown())` key to be present, so the fixture carries it too.
    conflict_snapshot: null,
    ts: 1700,
    ...over,
  };
}

// Checks the thrown value structurally rather than importing the ZodError class, but still
// requires a real ZodError (name + a non-empty `issues` array), not just "something throws".
function isZodLikeError(err: unknown): err is {
  issues: ReadonlyArray<{ message: string; path: ReadonlyArray<PropertyKey> }>;
  name: string;
} {
  return (
    typeof err === 'object' &&
    err !== null &&
    'name' in err &&
    (err as { name: unknown }).name === '$ZodError' && // the name `zod/mini` gives it
    'issues' in err &&
    Array.isArray((err as { issues: unknown }).issues)
  );
}

describe('intentFromRow', () => {
  it('maps a row to a branded, camelCase Intent', () => {
    const intent = intentFromRow(validRow());
    expect(intent).toMatchObject({
      id: ID1,
      entityTable: 'tasks',
      entityId: ENTITY,
      change: { status: 'blocked' },
      expectedRevision: 1,
      auditLabel: 'task.status.update',
      status: 'queued',
      ts: 1700,
    });
  });

  it('omits serverRevision entirely when the row column is null (exactOptionalPropertyTypes)', () => {
    const intent = intentFromRow(validRow({ server_revision: null }));
    expect('serverRevision' in intent).toBe(false);
  });

  it('includes serverRevision when the row column is set', () => {
    const intent = intentFromRow(validRow({ server_revision: 4 }));
    expect('serverRevision' in intent).toBe(true);
    expect(intent.serverRevision).toBe(4);
  });

  it('throws a ZodError with a useful message for a row missing a required field', () => {
    const bad = validRow();
    delete bad.id;
    let caught: unknown;
    try {
      intentFromRow(bad);
    } catch (err) {
      caught = err;
    }
    expect(caught).toBeDefined();
    expect(isZodLikeError(caught)).toBe(true);
    if (isZodLikeError(caught)) {
      expect(caught.issues.length).toBeGreaterThan(0);
      expect(caught.issues[0]?.path).toContain('id');
    }
  });
});

function conflictRow(over: Record<string, unknown> = {}): Record<string, unknown> {
  return validRow({
    status: 'rejected',
    conflict_snapshot: { revision: 5, value: { status: 'active' } },
    ...over,
  });
}

describe('conflictFromRow', () => {
  it('maps a row + its conflict_snapshot to an IntentConflict', () => {
    const conflict = conflictFromRow(conflictRow());
    expect(conflict).toMatchObject({
      intentId: ID1,
      entityTable: 'tasks',
      entityId: ENTITY,
      change: { status: 'blocked' },
      expectedRevision: 1,
      serverRevision: 5,
      serverValue: { status: 'active' },
    });
  });

  // conflict_snapshot is `z.nullable(z.unknown())` in `IntentRowSchema`: its inner `{ revision, value }`
  // shape is not Zod-validated, only cast opaquely (`as ConflictServerRow`) in conflictFromRow. A
  // malformed snapshot does not throw; it produces undefined fields where the shape does not match.
  it('does not validate the conflict_snapshot inner shape — a malformed snapshot silently yields undefined fields (pins existing opaque-cast behavior)', () => {
    const row = conflictRow({ conflict_snapshot: { unrelated: true } });
    expect(() => conflictFromRow(row)).not.toThrow();
    const conflict = conflictFromRow(row);
    expect(conflict.serverRevision).toBeUndefined();
    expect(conflict.serverValue).toBeUndefined();
  });

  it('throws a ZodError with a useful message for a row missing a required field', () => {
    const bad = conflictRow();
    delete bad.entity_id;
    let caught: unknown;
    try {
      conflictFromRow(bad);
    } catch (err) {
      caught = err;
    }
    expect(isZodLikeError(caught)).toBe(true);
    if (isZodLikeError(caught)) {
      expect(caught.issues.length).toBeGreaterThan(0);
      expect(caught.issues[0]?.path).toContain('entity_id');
    }
  });
});

// A plain reject carries no conflict_snapshot; `rejectFromRow` maps the naming fields off the
// (already-`rejected`) intent row itself.
describe('rejectFromRow', () => {
  it('maps a rejected row (no snapshot) to an IntentReject', () => {
    const reject = rejectFromRow(validRow({ status: 'rejected' }));
    expect(reject).toEqual({
      intentId: ID1,
      entityTable: 'tasks',
      entityId: ENTITY,
      change: { status: 'blocked' },
      auditLabel: 'task.status.update',
    });
  });

  it('throws a ZodError with a useful message for a row missing a required field', () => {
    const bad = validRow({ status: 'rejected' });
    delete bad.audit_label;
    let caught: unknown;
    try {
      rejectFromRow(bad);
    } catch (err) {
      caught = err;
    }
    expect(isZodLikeError(caught)).toBe(true);
    if (isZodLikeError(caught)) {
      expect(caught.issues.length).toBeGreaterThan(0);
      expect(caught.issues[0]?.path).toContain('audit_label');
    }
  });
});

describe('loadIntents rehydration', () => {
  const ULID_AS_UUID = '01563e3a-b5d3-d676-4c61-efb99302bd5b';
  it('accepts non-RFC ids and quarantines a bad row without failing the load', async () => {
    const rows = [
      validRow({ id: ULID_AS_UUID, entity_id: ULID_AS_UUID }),
      validRow({ id: '', ts: 2 }),
      validRow({ id: ID1, ts: 3 }),
    ];
    // The ids the quarantine transaction deleted from `intents`.
    const moved: unknown[] = [];
    const tx = {
      exec: async () => {},
      query: async (sql: string, params?: ReadonlyArray<unknown>) => {
        if (sql.startsWith('DELETE FROM intents')) moved.push(params?.[0]);
        return { rows: [] };
      },
    };
    const engine = {
      query: async () => ({ rows }),
      transaction: (fn: (t: typeof tx) => Promise<unknown>) => fn(tx),
    } as never;
    const loaded = await loadIntents(engine, '22222222-2222-4222-8222-222222222222' as never);
    expect(loaded.map((i) => i.id)).toEqual([ULID_AS_UUID, ID1]);
    expect(moved).toEqual(['']);
  });
});
