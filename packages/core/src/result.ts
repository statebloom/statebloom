/** The success half of {@link Result}: carries `value`. */
export interface Ok<T> {
  ok: true;
  value: T;
}
/** The failure half of {@link Result}: carries `error`. */
export interface Err<E> {
  error: E;
  ok: false;
}
/** A discriminated success/failure union (`ok: true | false`) — the base result type
 * {@link ParseResult}/{@link ErrorSummary}-flavored code specializes. Domain and application code
 * returns this instead of throwing; exceptions are reserved for true edges. */
export type Result<T, E> = Ok<T> | Err<E>;

/** Construct an {@link Ok}. */
export function ok<T>(value: T): Ok<T> {
  return { ok: true, value };
}

/** Construct an {@link Err}. */
export function err<E>(error: E): Err<E> {
  return { error, ok: false };
}

/** Transform an `Ok` value with `fn`; an `Err` passes through unchanged. */
export function map<T, E, U>(result: Result<T, E>, fn: (value: T) => U): Result<U, E> {
  if (result.ok) {
    return ok(fn(result.value));
  }
  return result;
}

/** Chain a `Result`-returning `fn` off an `Ok` value; an `Err` passes through unchanged
 * (Monadic bind — avoids nesting `Result<Result<T, E>, E>`). */
export function flatMap<T, E, U>(
  result: Result<T, E>,
  fn: (value: T) => Result<U, E>
): Result<U, E> {
  if (result.ok) {
    return fn(result.value);
  }
  return result;
}

/** Combine a record of `Result`s into a `Result` of a record: `Ok` only if every field is `Ok`,
 * short-circuiting on the first `Err` encountered (in `Object.entries` order). */
export function combine<T extends object, E>(results: {
  [K in keyof T]: Result<T[K], E>;
}): Result<T, E> {
  const values: Record<string, unknown> = {};
  for (const [key, result] of Object.entries(results) as [string, Result<unknown, E>][]) {
    if (!result.ok) {
      return result as Err<E>;
    }
    values[key] = result.value;
  }
  return ok(values as T);
}

/** Combine an array of `Result`s into a `Result` of an array: `Ok` only if every element is `Ok`,
 * short-circuiting on the first `Err`. The array-shaped counterpart to {@link combine}. */
export function all<T, E>(results: Array<Result<T, E>>): Result<Array<T>, E> {
  const values: Array<T> = [];
  for (const result of results) {
    if (!result.ok) {
      return result;
    }
    values.push(result.value);
  }
  return ok(values);
}
