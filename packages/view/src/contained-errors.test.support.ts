// Test-only helper. The `.test.` in the name keeps the compiled file out of the published package
// (`files`: `!dist/**/*.test.*`), and the name does not match Vitest's `*.test.ts` include.

const HANDLERS_KEY = Symbol.for('statebloom.render-error-handlers');

/**
 * Run `act` and return what elements contained during it (SB107), in order. `mount()` of
 * `@statebloom/testing` does not hear of these errors, so its cleanup does not fail the test on them. Mount the
 * element before, or append it in `act`: a `mount()` inside `act` would lose its own watcher.
 */
export function containedErrors(act: () => void): unknown[] {
  const scope = globalThis as { [HANDLERS_KEY]?: Set<(error: unknown) => void> | undefined };
  const handlers = scope[HANDLERS_KEY];
  const { error: print } = console;
  const contained: unknown[] = [];
  scope[HANDLERS_KEY] = new Set([(error: unknown) => contained.push(error)]);
  console.error = () => {};
  try {
    act();
  } finally {
    scope[HANDLERS_KEY] = handlers;
    console.error = print;
  }
  return contained;
}
