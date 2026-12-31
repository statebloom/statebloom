// Node only: needs a host with no `document`, like a server.
// SSR / non-DOM safety for the announcer primitive. This file has no `@vitest-environment` pragma
// on purpose: it runs in the repo's default `environment: 'node'` (see root `vitest.config.ts`),
// which has no `document`/`window` globals, like a real SSR host. The guard has the same shape as
// `define-unregistered-element-check.ts`: `typeof document === 'undefined'` is a no-op, never a throw.
import { describe, expect, it } from 'vitest';
import { announce, unmountAnnouncer } from './announcer.js';

describe('announce() — SSR / non-DOM safety', () => {
  it('does not throw when called with no document in scope', () => {
    expect(typeof document).toBe('undefined');
    expect(() => announce('Hello')).not.toThrow();
    expect(() => announce('Hello', { politeness: 'assertive' })).not.toThrow();
  });

  it('unmountAnnouncer() is also a no-op safe to call with no document', () => {
    expect(() => unmountAnnouncer()).not.toThrow();
  });
});
