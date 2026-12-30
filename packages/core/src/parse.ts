import { type Result, ok, err } from './result.js';
import { z } from 'zod';

/** A {@link Result} specialized to the parse boundary's error type, {@link ParseError}. */
export type ParseResult<T> = Result<T, ParseError>;

/** A single parse failure — one member of the {@link DomainError} taxonomy (`kind: 'parse'`). */
export interface ParseError {
  /** The raw failure behind the error: the value {@link safeParse} caught when the parser threw, or
   * the `ZodError` that {@link ZodParser} got, whose issues carry every path and message.
   * {@link summarizeError} drops it, so it never reaches a trace or an inspection snapshot. */
  cause?: unknown;
  code: string;
  /** Discriminant for the domain error taxonomy (see ./errors). */
  kind: 'parse';
  /** Fixed text naming no input (see {@link DomainError}). */
  message: string;
  /** Where in the input the failure is. A segment can be an object or record key from the input,
   * so it is never part of `message`; {@link summarizeError} drops it. */
  path?: Array<PropertyKey> | undefined;
  received?: unknown;
}

/** A single rejected row from a batch parse, keyed by its position in the input. */
export interface RowReject {
  error: ParseError;
  index: number;
  raw: unknown;
}

/**
 * Outcome of {@link parseRows}: the rows that parsed cleanly plus the rejects.
 * Partial success is intentional — the projection layer keeps good rows and
 * surfaces rejects as observability events rather than failing the whole batch.
 */
export interface ParsedRows<T> {
  rejects: ReadonlyArray<RowReject>;
  rows: ReadonlyArray<T>;
}

/** The generic parse-boundary contract: an `input` in, a {@link ParseResult} out — never a throw. */
export interface Parser<I, O> {
  parse(input: I): ParseResult<O>;
}

/** Construct a {@link ParseError}. */
export function parseError(
  message: string,
  code = 'parse-error',
  path: Array<PropertyKey> = []
): ParseError {
  return { kind: 'parse', code, message, path };
}

/** Run `parser` against `input`, catching a thrown error into a {@link ParseError} rather than
 * letting it propagate — the parse boundary never throws. The error's message is the fixed
 * `'parser threw'` and the thrown value is its `cause`, since an exception message can quote the
 * input. */
export function safeParse<I, O>(parser: Parser<I, O>, input: I): ParseResult<O> {
  try {
    return parser.parse(input);
  } catch (e) {
    return err({ ...parseError('parser threw'), cause: e });
  }
}

/** A {@link Parser} backed by a Zod schema: `schema.safeParse` in, {@link ParseResult} out. On
 * failure the {@link ParseError} has `code: 'validation-failed'`, the first issue's `path`, a fixed
 * `message` built from that issue's code and, where Zod reports one from the schema, its expected
 * type or format (`validation failed: invalid_type, expected number`), and the full `ZodError` as
 * `cause`. The message omits the path and Zod's own issue text because both can quote input keys
 * (an unrecognized key, a record key); read them from `path` and `cause`. */
export class ZodParser<T extends z.ZodTypeAny> implements Parser<unknown, z.infer<T>> {
  constructor(private schema: T) {}

  parse(input: unknown): ParseResult<z.infer<T>> {
    const result = this.schema.safeParse(input);
    if (result.success) {
      return ok(result.data);
    }
    const firstError = result.error.issues[0];
    return err({
      kind: 'parse',
      code: 'validation-failed',
      message: validationMessage(firstError),
      path: firstError?.path,
      received: input,
      cause: result.error,
    });
  }
}

// Only the issue code and the schema's own `expected`/`format` go in: Zod's issue text and its path
// can quote input keys.
function validationMessage(issue: z.core.$ZodIssue | undefined): string {
  if (!issue) return 'validation failed';
  switch (issue.code) {
    case 'invalid_type':
      return `validation failed: ${issue.code}, expected ${issue.expected}`;
    case 'invalid_format':
      return `validation failed: ${issue.code}, expected ${issue.format}`;
    default:
      return `validation failed: ${issue.code}`;
  }
}

/** Construct a {@link ZodParser} for `schema`. */
export function zodParser<T extends z.ZodTypeAny>(schema: T): ZodParser<T> {
  return new ZodParser(schema);
}

/** Parse an environment-variable bag (`process.env` or equivalent) against a Zod `schema`. */
export function envParser<T extends z.ZodTypeAny>(
  schema: T,
  env: Record<string, string | undefined>
): ParseResult<z.infer<T>> {
  return zodParser(schema).parse(env);
}

/**
 * Parse a batch of untrusted rows at a boundary. Each row is parsed once into a
 * total domain value; failures are collected as {@link RowReject}s rather than
 * thrown. Downstream consumers receive only well-typed rows and never re-check
 * shape (parse, don't validate).
 */
export function parseRows<T>(
  raws: Iterable<unknown>,
  parseRow: (raw: unknown) => ParseResult<T>
): ParsedRows<T> {
  const rows: Array<T> = [];
  const rejects: Array<RowReject> = [];
  let index = 0;
  for (const raw of raws) {
    const result = safeParse({ parse: parseRow }, raw);
    if (result.ok) {
      rows.push(result.value);
    } else {
      rejects.push({ index, raw, error: result.error });
    }
    index += 1;
  }
  return { rows, rejects };
}

/** Unwrap a {@link ParseResult}, throwing an `Error` (with `code`/`path`/`status` attached, and the
 * error's `cause` as the `Error`'s) on failure. Reserved for boundaries that must throw (e.g. a request handler) — everywhere else
 * should handle the `Result` directly rather than reaching for this. */
export function unwrapOrThrow<T>(result: ParseResult<T>): T {
  if (result.ok) {
    return result.value;
  }
  const error: Error & { code: string; path?: Array<PropertyKey> | undefined; status: number } =
    Object.assign(new Error(result.error.message, { cause: result.error.cause }), {
      code: result.error.code,
      path: result.error.path,
      status: 400,
    });
  throw error;
}
