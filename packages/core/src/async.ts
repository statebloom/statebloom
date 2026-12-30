/**
 * The lifecycle of an async operation, as a discriminated union rather than a bag of booleans —
 * `idle`/`loading` carry no payload, `success` carries `data`, `error` carries `error`, so a
 * `switch (state.kind)` can only read the field that actually exists for that state.
 */
export type AsyncState<T, E = Error> =
  | { kind: 'idle' }
  | { kind: 'loading' }
  | { data: T; kind: 'success' }
  | { error: E; kind: 'error' };

/** The initial {@link AsyncState}: no request has been made yet. */
export function idle<T, E = Error>(): AsyncState<T, E> {
  return { kind: 'idle' };
}

/** The in-flight {@link AsyncState}: a request is outstanding. */
export function loading<T, E = Error>(): AsyncState<T, E> {
  return { kind: 'loading' };
}

/** The resolved {@link AsyncState}, carrying the successful `data`. */
export function success<T, E = Error>(data: T): AsyncState<T, E> {
  return { data, kind: 'success' };
}

/** The rejected {@link AsyncState}, carrying the `error`. */
export function failure<T, E = Error>(error: E): AsyncState<T, E> {
  return { error, kind: 'error' };
}
