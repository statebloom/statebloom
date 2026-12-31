// Internal environment probe for this package. Not on any `exports` entry.
//
// NODE_ENV is read as the bare expression `process.env.NODE_ENV`. That exact text is what bundlers
// statically replace (Vite, webpack's `optimization.nodeEnv`), so a browser bundle, where there is no
// `process` global, still has the value of its build. The read is `try`-wrapped because an unbundled
// browser consumer (no-build import map) has no `process` and the bare identifier throws
// `ReferenceError`. Such a page cannot say that it is in development, so the answer there is `false`.
// It reads at call time, never at module load.
//
// `@statebloom/observe` keeps the same check in its `trace.ts` and does not export it, and this package
// keeps its own copy rather than add a public export there.

/** `true` when `NODE_ENV` can be read and is not `'production'`. */
export function isDevelopmentEnvironment(): boolean {
  try {
    return process.env.NODE_ENV !== 'production';
  } catch {
    return false;
  }
}
