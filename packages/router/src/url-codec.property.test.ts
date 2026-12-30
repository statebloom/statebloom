// Round-trip properties for `urlCodec`. The point of declaring both directions at one
// call site is that "parse and serialize are inverses" becomes a statement a machine can check —
// these are that check, on a codec built the way a consumer builds one (an enum with a default,
// a nullable free-text field, and a numeric field with a clamp).
import { describe, expect, it } from 'vitest';
import fc from 'fast-check';
import { z } from 'zod';
import { urlCodec } from './url-codec.js';

interface SampleState {
  page: number;
  q: string | null;
  view: 'board' | 'list';
}

const sampleCodec = urlCodec<SampleState>({
  page: {
    key: 'page',
    schema: z.coerce.number().int().min(1).max(999).catch(1),
    encode: (page) => (page === 1 ? null : String(page)),
    samples: [1, 2],
  },
  q: {
    key: 'q',
    schema: z.string().trim().min(1).nullable().catch(null),
    encode: (q) => q,
    samples: [null, 'sample'],
  },
  view: {
    key: 'view',
    schema: z.enum(['list', 'board']).catch('list'),
    encode: (view) => (view === 'list' ? null : view),
    samples: ['list', 'board'],
  },
});

/** Valid states only: what a control would hold, already in canonical form. */
const validStateArb: fc.Arbitrary<SampleState> = fc.record({
  page: fc.integer({ max: 999, min: 1 }),
  q: fc.option(
    fc.string({ maxLength: 24 }).filter((value) => value === value.trim() && value.length > 0),
    { nil: null }
  ),
  view: fc.constantFrom('board' as const, 'list' as const),
});

/** Arbitrary query strings, including keys the codec owns holding garbage. */
const searchArb: fc.Arbitrary<string> = fc
  .array(
    fc.tuple(
      fc.constantFrom('view', 'q', 'page', 'cursor', 'unrelated'),
      fc.string({ maxLength: 24 })
    ),
    { maxLength: 8 }
  )
  .map((entries) => {
    const params = new URLSearchParams();
    for (const [key, value] of entries) params.append(key, value);
    return params.toString();
  });

describe('urlCodec round-trip properties', () => {
  it('parse(serialize(state)) === state for every valid state', () => {
    fc.assert(
      fc.property(validStateArb, (state) => {
        expect(sampleCodec.parse(sampleCodec.serialize(state)).state).toEqual(state);
      })
    );
  });

  it('parse(serialize(state)) === canonicalize(state) for any state at all', () => {
    fc.assert(
      fc.property(
        fc.record({
          page: fc.integer(),
          q: fc.option(fc.string({ maxLength: 24 }), { nil: null }),
          view: fc.constantFrom('board' as const, 'list' as const),
        }),
        (state) => {
          expect(sampleCodec.parse(sampleCodec.serialize(state)).state).toEqual(
            sampleCodec.canonicalize(state)
          );
        }
      )
    );
  });

  it('parsing is a fixed point: canonicalizing twice changes nothing', () => {
    fc.assert(
      fc.property(searchArb, (search) => {
        const once = sampleCodec.parse(search);
        const twice = sampleCodec.parse(once.canonicalSearchParams);

        expect(twice.state).toEqual(once.state);
        expect(twice.canonicalSearchParams.toString()).toBe(once.canonicalSearchParams.toString());
        expect(twice.hasCanonicalChanges).toBe(false);
      })
    );
  });

  it('never throws, whatever the query string holds', () => {
    fc.assert(
      fc.property(fc.string({ maxLength: 64 }), (raw) => {
        expect(() => sampleCodec.parse(raw)).not.toThrow();
      })
    );
  });

  it('leaves params it does not own exactly as it found them', () => {
    fc.assert(
      fc.property(validStateArb, fc.string({ maxLength: 24 }), (state, cursor) => {
        const base = new URLSearchParams();
        base.set('cursor', cursor);

        expect(sampleCodec.serialize(state, base).get('cursor')).toBe(cursor);
        expect(sampleCodec.parse(base).canonicalSearchParams.get('cursor')).toBe(cursor);
      })
    );
  });

  it('patching one field leaves the others at their parsed values', () => {
    fc.assert(
      fc.property(
        validStateArb,
        fc.constantFrom('board' as const, 'list' as const),
        (state, view) => {
          const patched = sampleCodec.parse(
            sampleCodec.patch({ view }, sampleCodec.serialize(state))
          ).state;

          expect(patched).toEqual({ ...state, view });
        }
      )
    );
  });

  it('enumerate() yields states that are already canonical', () => {
    for (const state of sampleCodec.enumerate()) {
      expect(sampleCodec.parse(sampleCodec.serialize(state)).state).toEqual(state);
    }
  });
});
