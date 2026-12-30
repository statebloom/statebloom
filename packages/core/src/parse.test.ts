import { describe, expect, it } from 'vitest';
import { z } from 'zod';
import { zodParser, envParser, unwrapOrThrow, parseRows, parseError, safeParse } from './parse.js';
import { summarizeError } from './errors.js';
import type { ParseResult } from './parse.js';
import { ok, err, map, flatMap, combine, all } from './result.js';

describe('Result helpers', () => {
  it('map should transform value', () => {
    const result = ok(1);
    const transformed = map(result, (n) => n + 1);
    expect(transformed).toEqual(ok(2));
  });

  it('map should pass through error', () => {
    const result = err('fail');
    const transformed = map(result, (n: number) => n + 1);
    expect(transformed).toEqual(err('fail'));
  });

  it('flatMap should chain results', () => {
    const result = ok(1);
    const transformed = flatMap(result, (n) => ok(n + 1));
    expect(transformed).toEqual(ok(2));
  });

  it('combine should merge record of results', () => {
    const results = {
      a: ok(1),
      b: ok('test'),
    };
    const combined = combine(results);
    expect(combined).toEqual(ok({ a: 1, b: 'test' }));
  });

  it('combine should stop at first error', () => {
    const results = {
      a: ok(1),
      b: err('fail'),
      c: ok(3),
    };
    const combined = combine(results);
    expect(combined).toEqual(err('fail'));
  });

  it('all should merge array of results', () => {
    const results = [ok(1), ok(2)];
    const combined = all(results);
    expect(combined).toEqual(ok([1, 2]));
  });
});

describe('ZodParser', () => {
  const schema = z.object({
    id: z.string().uuid(),
    name: z.string(),
  });
  const parser = zodParser(schema);

  it('should parse valid input', () => {
    const input = { id: '00000000-0000-4000-8000-000000000000', name: 'test' };
    const result = parser.parse(input);
    expect(result).toEqual(ok(input));
  });

  it('should return error for invalid input', () => {
    const input = { id: 'invalid', name: 'test' };
    const result = parser.parse(input);
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.error.code).toBe('validation-failed');
      expect(result.error.message).toBe('validation failed: invalid_format, expected uuid');
      expect(result.error.path).toEqual(['id']);
    }
  });

  it('names the expected type for a wrong-typed declared key', () => {
    const result = parser.parse({ id: '00000000-0000-4000-8000-000000000000', name: 5 });
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.error.message).toBe('validation failed: invalid_type, expected string');
      expect(result.error.path).toEqual(['name']);
    }
  });

  it('gives a missing key the same fixed message as a wrong type', () => {
    const result = parser.parse({ id: '00000000-0000-4000-8000-000000000000' });
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.error.message).toBe('validation failed: invalid_type, expected string');
    }
  });

  it('keeps an unrecognized key out of the message and the summary, and the issues in cause', () => {
    const strict = zodParser(z.strictObject({ name: z.string() }));
    const result = strict.parse({ name: 'x', 'bob@example.com': 1 });
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.error.message).toBe('validation failed: unrecognized_keys');
      expect(summarizeError(result.error).message).not.toContain('bob@example.com');
      expect(result.error.cause).toBeInstanceOf(z.ZodError);
      expect(JSON.stringify((result.error.cause as z.ZodError).issues)).toContain(
        'bob@example.com'
      );
    }
  });

  it('keeps a record key out of the message and the summary, and the issues in cause', () => {
    const record = zodParser(z.record(z.string(), z.number()));
    const result = record.parse({ 'bob@example.com': 'not a number' });
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.error.message).toBe('validation failed: invalid_type, expected number');
      expect(JSON.stringify(summarizeError(result.error))).not.toContain('bob@example.com');
      expect(result.error.path).toEqual(['bob@example.com']);
      const issues = (result.error.cause as z.ZodError).issues;
      expect(issues[0]?.path).toEqual(['bob@example.com']);
    }
  });
});

describe('envParser', () => {
  it('should parse from record', () => {
    const schema = z.object({ PORT: z.coerce.number() });
    const result = envParser(schema, { PORT: '3000' });
    expect(result).toEqual(ok({ PORT: 3000 }));
  });
});

describe('parseRows', () => {
  // A boundary parser: unknown -> Result<{ n: number }>. Parses once, never throws.
  const parsePositive = (raw: unknown): ParseResult<{ n: number }> => {
    if (typeof raw !== 'number' || !Number.isInteger(raw) || raw <= 0) {
      return err(parseError(`not a positive integer: ${String(raw)}`));
    }
    return ok({ n: raw });
  };

  it('keeps good rows and collects rejects with their index (partial success)', () => {
    const result = parseRows([1, 'x', 2, -3], parsePositive);
    expect(result.rows).toEqual([{ n: 1 }, { n: 2 }]);
    expect(result.rejects.map((r) => r.index)).toEqual([1, 3]);
    expect(result.rejects[0]?.raw).toBe('x');
    expect(result.rejects[0]?.error.kind).toBe('parse');
  });

  it('returns all rows and no rejects when every row parses', () => {
    const result = parseRows([1, 2, 3], parsePositive);
    expect(result.rows).toHaveLength(3);
    expect(result.rejects).toHaveLength(0);
  });

  it('never throws even when the row parser throws', () => {
    const thrower = (): ParseResult<number> => {
      throw new Error('boom');
    };
    const result = parseRows([1, 2], thrower);
    expect(result.rows).toHaveLength(0);
    expect(result.rejects).toHaveLength(2);
    expect(result.rejects[0]?.error.cause).toEqual(new Error('boom'));
  });

  it('handles an empty input', () => {
    expect(parseRows([], parsePositive)).toEqual({ rows: [], rejects: [] });
  });
});

describe('safeParse', () => {
  it('keeps a thrown message, which can quote the input, in `cause` and out of the summary', () => {
    const thrown = new SyntaxError(
      'Unexpected token in JSON at {"email":"carol@example.com","token":"s3cr3t"} for bob@example.com'
    );
    const result = safeParse(
      {
        parse: (): ParseResult<number> => {
          throw thrown;
        },
      },
      'input'
    );
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.error.cause).toBe(thrown);
      const summary = summarizeError(result.error);
      expect(JSON.stringify(summary)).not.toMatch(/example\.com|s3cr3t/);
      expect(summary).toEqual({ kind: 'parse', message: 'parser threw' });
    }
  });
});

describe('unwrapOrThrow', () => {
  it('should return value for ok result', () => {
    expect(unwrapOrThrow(ok(1))).toBe(1);
  });

  it('should throw for error result', () => {
    const error = parseError('fail', 'test', ['a']);
    expect(() => unwrapOrThrow(err(error))).toThrow('fail');
  });

  it('carries the error cause onto the thrown Error', () => {
    const result = zodParser(z.object({ n: z.number() })).parse({ n: 'x' });
    expect(result.ok).toBe(false);
    if (!result.ok) {
      try {
        unwrapOrThrow(result);
        expect.unreachable();
      } catch (e) {
        expect((e as Error).message).toBe('validation failed: invalid_type, expected number');
        expect((e as Error).cause).toBe(result.error.cause);
      }
    }
  });
});
