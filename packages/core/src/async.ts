/**
 * The lifecycle of an async operation, as a discriminated union rather than a bag of booleans, so a
 * `switch (state.kind)` can only read the fields that exist for that state, and one that has to return a
 * value does not type-check while a kind is missing.
 *
 * | `kind`         | A request is in flight | Carries                                         |
 * | -------------- | ---------------------- | ----------------------------------------------- |
 * | `'idle'`       | no, none was made yet  | nothing                                         |
 * | `'loading'`    | yes                    | nothing: no request has succeeded yet           |
 * | `'refreshing'` | yes                    | `data` of the last success                      |
 * | `'success'`    | no                     | `data`                                          |
 * | `'error'`      | no, it failed          | `error`: no request has succeeded yet           |
 * | `'stale'`      | no, it failed          | `error`, and `data` of the last success         |
 *
 * An earlier success is what gives `data`, whatever its value: a request that succeeded with `undefined` is
 * followed by `refreshing` or `stale`.
 */
export type AsyncState<T, E = Error> =
  | { kind: 'idle' }
  | { kind: 'loading' }
  | { data: T; kind: 'refreshing' }
  | { data: T; kind: 'success' }
  | { error: E; kind: 'error' }
  | { data: T; error: E; kind: 'stale' };

/** The initial {@link AsyncState}: no request has been made yet. */
export function idle<T, E = Error>(): AsyncState<T, E> {
  return { kind: 'idle' };
}

/** The in-flight {@link AsyncState} before any success: a request is outstanding and there is no data. */
export function loading<T, E = Error>(): AsyncState<T, E> {
  return { kind: 'loading' };
}

/** The in-flight {@link AsyncState} after a success, carrying the `data` of that success. */
export function refreshing<T, E = Error>(data: T): AsyncState<T, E> {
  return { data, kind: 'refreshing' };
}

/** The resolved {@link AsyncState}, carrying the successful `data`. */
export function success<T, E = Error>(data: T): AsyncState<T, E> {
  return { data, kind: 'success' };
}

/** The rejected {@link AsyncState} before any success, carrying the `error`. */
export function failure<T, E = Error>(error: E): AsyncState<T, E> {
  return { error, kind: 'error' };
}

/** The rejected {@link AsyncState} after a success, carrying the `data` of that success and the `error`. */
export function stale<T, E = Error>(data: T, error: E): AsyncState<T, E> {
  return { data, error, kind: 'stale' };
}
