// @vitest-environment happy-dom
// Node only: these switch `NODE_ENV` at run time, which a browser bundle has fixed at build time.
// A signal converted to a string throws a named error in development builds. The throw
// fires on exactly the positions lit-html converts with `String()` (text child, attribute) and never
// on property, event or boolean bindings.
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup } from '@statebloom/testing';

afterEach(() => {
  cleanup();
  document.body.replaceChildren();
  vi.unstubAllEnvs();
  vi.resetModules();
});

describe('signal converted to a string throws in development', () => {
  it('production builds do not throw', async () => {
    vi.stubEnv('NODE_ENV', 'production');
    vi.resetModules();
    const { signal: prodSignal } = await import('./signals.js');
    expect(() => String(prodSignal(1))).not.toThrow();
  });
});
