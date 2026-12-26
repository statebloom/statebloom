// @vitest-environment happy-dom
// Node only: these switch `NODE_ENV` at run time, which a browser bundle has fixed at build time.
// Coverage for ADR-0006 §2 (adrs/0006-reactive-controller-protocol-scoped-registry.md,
// "The default is a configurable prefix and a registration guard"). `defineElement`
// is the single registration guard for custom elements (the `if (!customElements.get(name))`
// pattern); `tag()` + `configureTagPrefix()` give templates a single source of truth for the tag
// prefix (default `sb`, overridable once at bootstrap) instead of bare string literals.
import { afterEach, describe, expect, it, vi } from 'vitest';
import { DEFAULT_TAG_PREFIX, configureTagPrefix, defineElement } from './define-element.js';
import { withNodeEnv } from './environment.test.support.js';

let tagSeq = 0;
const freshName = (): `${string}-${string}` => `sb-define-element-test-${tagSeq++}`;

// The prefix is module-level global state (the ADR's "single source of truth"); reset it after every
// test so a test that reconfigures the prefix never leaks into an unrelated test in this file.
afterEach(() => {
  configureTagPrefix(DEFAULT_TAG_PREFIX);
});

describe('defineElement', () => {
  // A collision that only warns and silently keeps the first registration is a correctness trap an
  // embedder can miss entirely. The default follows the repo-wide fail-loud-dev/fail-soft-prod
  // convention (the shared `isProductionEnvironment()` in environment.ts): throw
  // in dev/test, where an unexpected collision is always a real bug (ADR-0006 §2 records
  // why HMR needs no dev exception), and warn-and-keep-first in production, so a registration
  // collision never crashes a production render. `onCollision` is the explicit override for either
  // extreme.
  describe('collision default (dev/test throw, prod warn, onCollision override)', () => {
    it('warns and no-ops (does not throw) when NODE_ENV is production', () => {
      withNodeEnv('production', () => {
        const name = freshName();
        class FirstCtor extends HTMLElement {}
        class SecondCtor extends HTMLElement {}
        const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});

        defineElement(name, FirstCtor);
        expect(() => defineElement(name, SecondCtor)).not.toThrow();

        expect(customElements.get(name)).toBe(FirstCtor); // first registration wins
        expect(warn).toHaveBeenCalledTimes(1);
        expect(warn.mock.calls[0]?.[0]).toContain(name); // the warning names the colliding tag
        warn.mockRestore();
      });
    });
  });

  // The mirror case of the same-name collision above. The Custom Elements spec forbids registering
  // the same constructor under a second, different tag, and `customElements.define` itself throws a
  // raw `NotSupportedError` for it that names neither tag. The guard detects it via a side-table
  // (constructor to its registered tag, since `customElements` exposes no reverse lookup) and routes
  // it through the same dev-throws/prod-warns policy as the name-collision path, naming both tags
  // and the constructor.
  describe('same-constructor-different-tag collision', () => {
    it('warns and no-ops (does not throw) when NODE_ENV is production', () => {
      withNodeEnv('production', () => {
        const firstName = freshName();
        const secondName = freshName();
        class SharedCtor extends HTMLElement {}
        const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});

        defineElement(firstName, SharedCtor);
        expect(() => defineElement(secondName, SharedCtor)).not.toThrow();

        expect(customElements.get(secondName)).toBeUndefined();
        expect(warn).toHaveBeenCalledTimes(1);
        expect(warn.mock.calls[0]?.[0]).toContain(firstName);
        warn.mockRestore();
      });
    });
  });
});
