import { describe, expect, it } from 'vitest';
import type { ProjectionSource } from '@statebloom/boundaries';
import { queryError, safeParse, type ParseResult } from '@statebloom/core';
import { instrument, sampleTrace, SpanError, traced, type TraceEvent } from './trace.js';
import { createTraceBuffer } from './buffer.js';
import { redact } from './redact.js';

interface Params {
  minUrgency: number;
  // A field that would carry PII if logged raw.
  ownerName: string;
}
interface Row {
  id: string;
}

// Trace ids on either side of a 0.5 sampling rate (the decision is a pure function of the id).
const IDS = Array.from({ length: 64 }, (_, i) => `t${i}`);
const SAMPLED_AT_HALF = IDS.find((id) => sampleTrace(id, 0.5)) ?? '';
const UNSAMPLED_AT_HALF = IDS.find((id) => !sampleTrace(id, 0.5)) ?? '';

function source(rows: Row[], opts: { fail?: unknown } = {}): ProjectionSource<Params, Row> {
  return {
    async query() {
      if (opts.fail !== undefined) throw opts.fail;
      return { rows, start: 0, count: rows.length };
    },
    subscribe() {
      return () => {};
    },
  };
}

describe('redact', () => {
  it('strips strings and unlisted numbers but keeps booleans and structure', () => {
    expect(redact({ minUrgency: 5, ownerName: 'Ada Lovelace', flag: true })).toEqual({
      minUrgency: '‹num›',
      ownerName: '‹str›',
      flag: true,
    });
  });

  it('replaces a symbol with a constant tag that carries no description', () => {
    const out = redact(Symbol('secret'));
    expect(out).toBe('‹sym›');
    expect(JSON.stringify(out)).not.toContain('secret');
    const nested = redact({ k: Symbol('hunter2') }) as Record<string, unknown>;
    expect(nested['k']).toBe('‹sym›');
  });

  it('keeps an own "__proto__" key as a data property without touching the prototype', () => {
    // JSON.parse creates a genuine own `__proto__` property (a plain literal would set the prototype).
    const input = JSON.parse('{"__proto__":{"n":1,"s":"secret"},"ok":2}') as unknown;
    const out = redact(input) as Record<string, unknown>;
    expect(Object.getPrototypeOf(out)).toBe(Object.prototype);
    expect(Object.keys(out).sort()).toEqual(['__proto__', 'ok']);
    expect(Object.getOwnPropertyDescriptor(out, '__proto__')?.value).toEqual({
      n: '‹num›',
      s: '‹str›',
    });
    expect(out['n']).toBeUndefined(); // the redacted object did not become our prototype
  });
});

describe('redact numbers', () => {
  it('keeps the listed window and count params, at the edges of the range', () => {
    const params = { start: 0, end: 10_000_000, limit: 50, offset: 100 };
    const counts = { count: 3, changes: 2, deltas: 1 };
    expect(redact(params)).toEqual(params);
    expect(redact(counts)).toEqual(counts);
  });

  it('tags a listed name whose value is not a small whole number', () => {
    const values = [4_155_551_234, 10_000_001, -1, 1.5, Number.NaN, Infinity, 5n];
    expect(values.map((start) => redact({ start }))).toEqual(
      values.map(() => ({ start: '‹num›' }))
    );
  });

  it('keeps a number only as a direct member of the params', () => {
    expect(redact(7)).toBe('‹num›');
    expect(redact([7])).toEqual(['‹num›']);
    expect(redact({ w: { start: 7 }, limit: [7] })).toEqual({
      w: { start: '‹num›' },
      limit: ['‹num›'],
    });
  });

  it('tags the listed names too with numbers: tag', () => {
    const change = { start: 1, salary: 185_000, otp: 123_456n, dob: [1990, 4, 17] };
    expect(redact(change, { numbers: 'tag' })).toEqual({
      start: '‹num›',
      salary: '‹num›',
      otp: '‹num›',
      dob: ['‹num›', '‹num›', '‹num›'],
    });
  });
});

describe('redact keys', () => {
  it('tags a key that is data, at every depth, and keeps one entry for each', () => {
    const contacts = {
      'bob@example.com': true,
      'ada@example.com': false,
      '+1 415 555 1234': true,
      '4155551234': true,
    };
    const tagged = { '‹key 1›': expect.anything() };
    const out = redact({ contacts, list: [contacts], a: { b: contacts } });
    const json = JSON.stringify(out);
    expect(json).not.toMatch(/example\.com|415/);
    expect(out).toMatchObject({ contacts: tagged, list: [tagged], a: { b: tagged } });
    expect(Object.keys((out as unknown as { contacts: object }).contacts)).toHaveLength(4);
  });

  it('keeps a plain identifier of at most 64 characters', () => {
    const longest = 'a'.repeat(64);
    const kept = { _id: null, $ref: null, 'due-date2': null, [longest]: null };
    expect(redact(kept)).toEqual(kept);
    expect(redact({ [`${longest}a`]: null, '2fa': null, 'a.b': null })).toEqual({
      '‹key 1›': null,
      '‹key 2›': null,
      '‹key 3›': null,
    });
  });

  it('lets nothing through from a Date, Map, Set or typed array', () => {
    const out = redact({
      born: new Date('1990-04-17'),
      byEmail: new Map([['bob@example.com', 4_155_551_234]]),
      emails: new Set(['bob@example.com']),
      phone: new BigInt64Array([4_155_551_234n]),
      digits: new Uint8Array([4, 1, 5]),
    });
    expect(out).toEqual({ born: {}, byEmail: {}, emails: {}, phone: '‹bin›', digits: '‹bin›' });
  });
});

describe('traced params', () => {
  it('emits no phone number, account number or email from params or keys', async () => {
    const events: TraceEvent[] = [];
    await traced(
      'store',
      'query',
      {
        start: 4_155_551_234,
        account: 12_345_678_901,
        by: { 'bob@example.com': { '4155551234': 12_345_678_901n } },
      },
      (e) => events.push(e),
      async () => {},
      { enabled: true }
    );
    expect(events).toHaveLength(1);
    expect(JSON.stringify(events)).not.toMatch(/4155551234|12345678901|example\.com/);
  });
});

describe('redact booleans option', () => {
  it('tags true and false alike at every depth, independently of numbers', () => {
    const payload = (flag: boolean) => ({ consent: flag, list: [flag, { deep: flag }], n: 5 });
    expect(redact(payload(true), { booleans: 'tag' })).toEqual({
      consent: '‹bool›',
      list: ['‹bool›', { deep: '‹bool›' }],
      n: '‹num›',
    });
    expect(redact(payload(false), { booleans: 'tag' })).toEqual(
      redact(payload(true), { booleans: 'tag' })
    );
    expect(redact(payload(true))).toMatchObject({ consent: true });
  });
});

describe('traced error messages', () => {
  async function tracedError(thrown: unknown): Promise<unknown> {
    const events: TraceEvent[] = [];
    await traced(
      'store',
      'emit',
      { title: 'x' },
      (e) => events.push(e),
      async () => {
        throw thrown;
      },
      { enabled: true }
    ).catch(() => {});
    const event = events[0];
    return event && !event.ok ? event.error : undefined;
  }

  it('carries no quoted user input from a raw error message', async () => {
    const error = await tracedError(
      new Error('invalid input syntax for type uuid: "alice@example.com"')
    );
    expect(error).toEqual({ kind: 'query', message: 'Error' });
  });

  it('carries no unquoted user input from a raw error message', async () => {
    const error = await tracedError(new Error('user bob@example.com not found'));
    expect(JSON.stringify(error)).not.toContain('bob@example.com');
    expect(error).toEqual({ kind: 'query', message: 'Error' });
  });

  it('names an error by its class, not by the name and code the object carries', async () => {
    class DatabaseError extends Error {}
    const named = Object.assign(new DatabaseError('x'), { code: '4155550142', name: 'carol' });
    expect(await tracedError(named)).toEqual({ kind: 'query', message: 'DatabaseError' });
    expect(await tracedError(Object.assign(new Error('x'), { name: 'carol' }))).toEqual({
      kind: 'query',
      message: 'Error',
    });
    const disguised = Object.assign(new TypeError('x'), { constructor: { name: 'carol' } });
    expect(await tracedError(disguised)).toEqual({ kind: 'query', message: 'TypeError' });
    expect(await tracedError('token=s3cr3t')).toEqual({ kind: 'query', message: 'Thrown' });
  });

  it("keeps the browser's own name of a DOMException, not one its thrower made up", async () => {
    const summary = async (name: string) => tracedError(new DOMException('x', name));
    expect(await summary('QuotaExceededError')).toEqual({
      kind: 'query',
      message: 'QuotaExceededError',
    });
    expect(await summary('carol')).toEqual({ kind: 'query', message: 'DOMException' });
  });

  it('keeps the text of a SpanError, without its cause', async () => {
    const error = new SpanError('sync', 'stream dropped', 'for carol@example.com');
    expect(error.cause).toBe('for carol@example.com');
    expect(await tracedError(error)).toEqual({ kind: 'sync', message: 'stream dropped' });
  });

  it('keeps the kind alone of a thrown object that looks like a domain error', async () => {
    const text = 'no access for carol@example.com';
    for (const thrown of [
      { kind: 'permission', message: text },
      { ...new SpanError('permission', text), message: text, name: 'SpanError' },
    ]) {
      expect(await tracedError(thrown)).toEqual({ kind: 'permission', message: 'Thrown' });
    }
    expect(await tracedError(Object.assign(new Error(text), { kind: 'permission' }))).toEqual({
      kind: 'permission',
      message: 'Error',
    });
    // Nor a `kind` of its own: only those of the taxonomy are kept.
    expect(await tracedError({ kind: 'carol@example.com', message: text })).toEqual({
      kind: 'query',
      message: 'Thrown',
    });
  });

  it('keeps no text of a domain error wrapping a thrown message', async () => {
    const parsed = safeParse(
      {
        parse: (): ParseResult<number> => {
          throw new SyntaxError('bad JSON {"email":"dave@example.com"} from dave@example.com');
        },
      },
      'input'
    );
    const error = await tracedError(parsed.ok ? undefined : parsed.error);
    expect(JSON.stringify(error)).not.toContain('example.com');
    expect(error).toEqual({ kind: 'parse', message: 'Thrown' });
  });
});

describe('instrument', () => {
  it('forwards setWindow to the inner source', () => {
    const windows: Array<[number, number]> = [];
    const inner: ProjectionSource<Params, Row> = {
      ...source([]),
      setWindow: (start, end) => {
        windows.push([start, end]);
      },
    };
    instrument('projection', inner, () => {}, { enabled: true }).setWindow?.(100, 150);
    expect(windows).toEqual([[100, 150]]);
  });

  it('a source without setWindow yields a wrapper without it', () => {
    const wrapped = instrument('projection', source([]), () => {}, { enabled: true });
    expect(wrapped.setWindow).toBeUndefined();
  });

  it('forwards subscribeFrames params and callback and returns the inner unsubscribe', () => {
    const calls: Array<[Params, unknown]> = [];
    const unsub = (): void => {};
    const inner: ProjectionSource<Params, Row> = {
      ...source([]),
      subscribeFrames: (params, onFrame) => {
        calls.push([params, onFrame]);
        return unsub;
      },
    };
    const onFrame = (): void => {};
    const params = { minUrgency: 1, ownerName: 'bob' };
    const result = instrument('projection', inner, () => {}, { enabled: true }).subscribeFrames?.(
      params,
      onFrame
    );
    expect(calls).toEqual([[params, onFrame]]);
    expect(result).toBe(unsub);
  });

  it('a source without subscribeFrames yields a wrapper without it', () => {
    const wrapped = instrument('projection', source([]), () => {}, { enabled: true });
    expect(wrapped.subscribeFrames).toBeUndefined();
  });

  it('subscribeFrames emits one redacted subscribe event when enabled, none when off', () => {
    const inner: ProjectionSource<Params, Row> = {
      ...source([]),
      subscribeFrames: () => () => {},
    };
    const params = { minUrgency: 1, ownerName: 'alice@example.com' };
    const events: TraceEvent[] = [];
    instrument('projection', inner, (e) => events.push(e), { enabled: true }).subscribeFrames?.(
      params,
      () => {}
    );
    expect(events).toHaveLength(1);
    expect(events[0]?.op).toBe('subscribe');
    expect(JSON.stringify(events[0])).not.toContain('alice@example.com');

    const off: TraceEvent[] = [];
    instrument('projection', inner, (e) => off.push(e), {
      enabled: false,
      sampleRate: 0.5,
      newId: () => UNSAMPLED_AT_HALF,
    }).subscribeFrames?.(params, () => {});
    expect(off).toEqual([]);
  });

  it('emits a redacted ok event with count, queryable from the buffer', async () => {
    const buf = createTraceBuffer();
    const src = instrument('projection', source([{ id: 'a' }]), buf.sink, {
      enabled: true,
      now: () => 1000,
      clock: (() => {
        let n = 0;
        return () => (n += 5);
      })(),
    });

    const result = await src.query({ minUrgency: 1, ownerName: 'Grace Hopper' });
    expect(result.count).toBe(1);

    const events = buf.all();
    expect(events).toHaveLength(1);
    const [e] = events;
    expect(e?.boundary).toBe('projection');
    expect(e?.op).toBe('query');
    expect(e?.ok).toBe(true);
    expect(e && e.ok && e.count).toBe(1);
    expect(e?.durationMs).toBe(5);
    // PII never reaches the event.
    expect(JSON.stringify(e?.params)).not.toContain('Grace Hopper');
  });

  it('emits an err event and re-throws when the source rejects', async () => {
    const buf = createTraceBuffer();
    const src = instrument('projection', source([], { fail: queryError('boom', 'q') }), buf.sink, {
      enabled: true,
    });

    await expect(src.query({ minUrgency: 0, ownerName: 'x' })).rejects.toBeTruthy();
    const errs = buf.errors();
    expect(errs).toHaveLength(1);
    expect(errs[0]?.error).toEqual({ kind: 'query', message: 'Thrown' });
  });

  it('summarizes non-domain thrown values without leaking them', async () => {
    const buf = createTraceBuffer();
    const src = instrument('store', source([], { fail: new Error('raw db error') }), buf.sink, {
      enabled: true,
    });
    await expect(src.query({ minUrgency: 0, ownerName: 'x' })).rejects.toThrow('raw db error');
    expect(buf.errors()[0]?.error.kind).toBe('query');
  });

  it('emits a subscribe event', () => {
    const buf = createTraceBuffer();
    const src = instrument('store', source([]), buf.sink, { enabled: true });
    src.subscribe({ minUrgency: 0, ownerName: 'x' }, () => {});
    expect(buf.all()[0]?.op).toBe('subscribe');
  });

  it('is dev-gated: returns the source unchanged and emits nothing when off', async () => {
    const buf = createTraceBuffer();
    const original = source([{ id: 'a' }]);
    const src = instrument('projection', original, buf.sink, { enabled: false });
    expect(src).toBe(original); // zero-overhead pass-through
    await src.query({ minUrgency: 0, ownerName: 'x' });
    expect(buf.all()).toHaveLength(0);
  });

  it('samples in production by trace id when sampleRate > 0', async () => {
    const buf = createTraceBuffer();
    let id = SAMPLED_AT_HALF;
    const src = instrument('projection', source([{ id: 'a' }]), buf.sink, {
      enabled: false,
      sampleRate: 0.5,
      newId: () => id,
    });
    await src.query({ minUrgency: 0, ownerName: 'x' }); // sampled trace ⇒ emit
    id = UNSAMPLED_AT_HALF;
    await src.query({ minUrgency: 0, ownerName: 'x' }); // unsampled trace ⇒ skip
    expect(buf.all()).toHaveLength(1);
  });
});

describe('traced', () => {
  it('emits a redacted ok event with caller-supplied count', async () => {
    const buf = createTraceBuffer();
    const out = await traced(
      'projection',
      'query',
      { minUrgency: 1, ownerName: 'Grace Hopper' },
      buf.sink,
      async () => ({ rows: [], start: 0, count: 7 }),
      {
        enabled: true,
        now: () => 1000,
        clock: (() => {
          let n = 0;
          return () => (n += 3);
        })(),
        count: (r) => r.count,
      }
    );
    expect(out.count).toBe(7);
    const [e] = buf.all();
    expect(e?.boundary).toBe('projection');
    expect(e?.op).toBe('query');
    expect(e?.ok && e.count).toBe(7);
    expect(e?.durationMs).toBe(3);
    expect(JSON.stringify(e?.params)).not.toContain('Grace Hopper');
  });

  it('emits an err event (taxonomy) and re-throws', async () => {
    const buf = createTraceBuffer();
    await expect(
      traced(
        'store',
        'emit',
        { entityId: 'x' },
        buf.sink,
        async () => {
          throw queryError('boom', 'emit');
        },
        { enabled: true }
      )
    ).rejects.toBeTruthy();
    expect(buf.errors()[0]?.error).toEqual({ kind: 'query', message: 'Thrown' });
  });

  it('is dev-gated: runs fn but emits nothing when disabled', async () => {
    const buf = createTraceBuffer();
    const out = await traced('store', 'flush', {}, buf.sink, async () => 42, { enabled: false });
    expect(out).toBe(42);
    expect(buf.all()).toHaveLength(0);
  });

  it('samples by trace id when sampleRate > 0', async () => {
    const buf = createTraceBuffer();
    await traced('sync', 'apply', {}, buf.sink, async () => 1, {
      enabled: false,
      sampleRate: 0.5,
      newId: () => SAMPLED_AT_HALF,
    });
    await traced('sync', 'apply', {}, buf.sink, async () => 1, {
      enabled: false,
      sampleRate: 0.5,
      newId: () => UNSAMPLED_AT_HALF,
    });
    expect(buf.all().map((e) => e.traceId)).toEqual([SAMPLED_AT_HALF]);
  });
});

describe('TraceBuffer', () => {
  it('is bounded and ranks slowest first', () => {
    const buf = createTraceBuffer(2);
    buf.sink({
      t: 0,
      boundary: 'b',
      op: 'query',
      params: redact({}),
      durationMs: 1,
      ok: true,
      traceId: 't',
      spanId: 's1',
    });
    buf.sink({
      t: 0,
      boundary: 'b',
      op: 'query',
      params: redact({}),
      durationMs: 9,
      ok: true,
      traceId: 't',
      spanId: 's9',
    });
    buf.sink({
      t: 0,
      boundary: 'b',
      op: 'query',
      params: redact({}),
      durationMs: 5,
      ok: true,
      traceId: 't',
      spanId: 's5',
    });
    const all = buf.all();
    expect(all).toHaveLength(2); // capacity enforced, oldest dropped
    expect(buf.slowest(1)[0]?.durationMs).toBe(9);
  });

  it.each([Number.NaN, -1, 2.5])('refuses a capacity of %d', (capacity) => {
    expect(() => createTraceBuffer(capacity)).toThrow(RangeError);
    expect(() => createTraceBuffer(capacity)).toThrow(`capacity cannot be ${capacity}`);
  });

  it.each([
    { capacity: 0, kept: 0 },
    { capacity: Number.POSITIVE_INFINITY, kept: 600 },
  ])('of capacity $capacity keeps $kept of 600 events', ({ capacity, kept }) => {
    const buf = createTraceBuffer(capacity);
    for (let i = 0; i < 600; i += 1) {
      buf.sink({
        t: i,
        boundary: 'b',
        op: 'query',
        params: redact({}),
        durationMs: 1,
        ok: true,
        traceId: 't',
        spanId: `s${i}`,
      });
    }
    expect(buf.all()).toHaveLength(kept);
  });
});
