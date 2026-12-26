// Coverage for ADR-0006 §2 (adrs/0006-reactive-controller-protocol-scoped-registry.md,
// "The default is a configurable prefix and a registration guard"). `defineElement`
// is the single registration guard for custom elements (the `if (!customElements.get(name))`
// pattern); `tag()` + `configureTagPrefix()` give templates a single source of truth for the tag
// prefix (default `sb`, overridable once at bootstrap) instead of bare string literals.
import { afterEach, describe, expect, it, vi } from 'vitest';
import { DEFAULT_TAG_PREFIX, configureTagPrefix, defineElement, tag } from './define-element.js';
import { withNodeEnv } from './environment.test.support.js';

let tagSeq = 0;
const freshName = (): `${string}-${string}` => `sb-define-element-test-${tagSeq++}`;

// The prefix is module-level global state (the ADR's "single source of truth"); reset it after every
// test so a test that reconfigures the prefix never leaks into an unrelated test in this file.
afterEach(() => {
  configureTagPrefix(DEFAULT_TAG_PREFIX);
});

describe('defineElement', () => {
  it('registers a not-yet-defined tag and does not warn', () => {
    const name = freshName();
    class FirstCtor extends HTMLElement {}
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});

    defineElement(name, FirstCtor);

    expect(customElements.get(name)).toBe(FirstCtor);
    expect(warn).not.toHaveBeenCalled();
    warn.mockRestore();
  });

  it('no-ops without warning when re-defining the identical (name, ctor) pair', () => {
    const name = freshName();
    class SameCtor extends HTMLElement {}
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});

    defineElement(name, SameCtor);
    defineElement(name, SameCtor); // hot-reload-style re-registration of the exact same class

    expect(customElements.get(name)).toBe(SameCtor);
    expect(warn).not.toHaveBeenCalled();
    warn.mockRestore();
  });

  // A collision that only warns and silently keeps the first registration is a correctness trap an
  // embedder can miss entirely. The default follows the repo-wide fail-loud-dev/fail-soft-prod
  // convention (the shared `isProductionEnvironment()` in environment.ts): throw
  // in dev/test, where an unexpected collision is always a real bug (ADR-0006 §2 records
  // why HMR needs no dev exception), and warn-and-keep-first in production, so a registration
  // collision never crashes a production render. `onCollision` is the explicit override for either
  // extreme.
  describe('collision default (dev/test throw, prod warn, onCollision override)', () => {
    it('throws in the default (non-production) environment when a different ctor already holds the tag', () => {
      const name = freshName();
      class FirstCtor extends HTMLElement {}
      class SecondCtor extends HTMLElement {}

      defineElement(name, FirstCtor);
      expect(() => defineElement(name, SecondCtor)).toThrow(name);

      expect(customElements.get(name)).toBe(FirstCtor); // first registration still wins; no clobber
    });

    // The dev-throw message carries a stable doc anchor, so a coding agent hitting this collision
    // has a next step beyond "this is a bug". The substring check sits with this diagnostic's own
    // coverage, so an edit that drops the anchor fails here too.
    it('names a public docs-site anchor pointing at its documentation', () => {
      const name = freshName();
      class FirstCtor extends HTMLElement {}
      class SecondCtor extends HTMLElement {}

      defineElement(name, FirstCtor);
      expect(() => defineElement(name, SecondCtor)).toThrow(
        /https:\/\/docs\.statebloom\.dev\/diagnostics\/#custom-element-registration-safety/
      );
    });

    it('does not throw for an undefined NODE_ENV (defaults to the dev/test fail-loud posture)', () => {
      withNodeEnv(undefined, () => {
        const name = freshName();
        class FirstCtor extends HTMLElement {}
        class SecondCtor extends HTMLElement {}

        defineElement(name, FirstCtor);
        expect(() => defineElement(name, SecondCtor)).toThrow(name);
      });
    });

    it('lets an embedder fail loud on collision via an onCollision that throws, overriding the default in any environment', () => {
      const name = freshName();
      class FirstCtor extends HTMLElement {}
      class SecondCtor extends HTMLElement {}

      defineElement(name, FirstCtor);

      expect(() =>
        defineElement(name, SecondCtor, {
          onCollision: (collidingName) => {
            throw new Error(`refusing to re-register ${collidingName}`);
          },
        })
      ).toThrow(name);

      expect(customElements.get(name)).toBe(FirstCtor); // first registration still wins; no clobber
    });

    it('lets onCollision override the default throw in dev/test (e.g. to warn-and-keep-first)', () => {
      const name = freshName();
      class FirstCtor extends HTMLElement {}
      class SecondCtor extends HTMLElement {}
      const onCollision = vi.fn();

      defineElement(name, FirstCtor);
      expect(() => defineElement(name, SecondCtor, { onCollision })).not.toThrow();

      expect(onCollision).toHaveBeenCalledWith(name, FirstCtor);
      expect(customElements.get(name)).toBe(FirstCtor);
    });
  });

  // The mirror case of the same-name collision above. The Custom Elements spec forbids registering
  // the same constructor under a second, different tag, and `customElements.define` itself throws a
  // raw `NotSupportedError` for it that names neither tag. The guard detects it via a side-table
  // (constructor to its registered tag, since `customElements` exposes no reverse lookup) and routes
  // it through the same dev-throws/prod-warns policy as the name-collision path, naming both tags
  // and the constructor.
  describe('same-constructor-different-tag collision', () => {
    it('throws in the default (non-production) environment, naming both tags, when the same ctor is registered under a second tag', () => {
      const firstName = freshName();
      const secondName = freshName();
      class SharedCtor extends HTMLElement {}

      defineElement(firstName, SharedCtor);
      expect(() => defineElement(secondName, SharedCtor)).toThrow();

      let thrown: unknown;
      try {
        defineElement(freshName(), SharedCtor);
      } catch (error) {
        thrown = error;
      }
      expect(thrown).toBeInstanceOf(Error);
      expect((thrown as Error).message).toContain(firstName);

      // The second tag must not end up bound to the shared constructor: the native `define` is never
      // attempted for the colliding registration.
      expect(customElements.get(secondName)).toBeUndefined();
    });

    // Same doc-anchor contract as the same-name collision above.
    it('names a public docs-site anchor pointing at its documentation', () => {
      const firstName = freshName();
      const secondName = freshName();
      class SharedCtor extends HTMLElement {}

      defineElement(firstName, SharedCtor);
      expect(() => defineElement(secondName, SharedCtor)).toThrow(
        /https:\/\/docs\.statebloom\.dev\/diagnostics\/#custom-element-registration-safety/
      );
    });

    it('does not throw for an undefined NODE_ENV (defaults to the dev/test fail-loud posture)', () => {
      withNodeEnv(undefined, () => {
        const firstName = freshName();
        const secondName = freshName();
        class SharedCtor extends HTMLElement {}

        defineElement(firstName, SharedCtor);
        expect(() => defineElement(secondName, SharedCtor)).toThrow();
      });
    });

    it('lets onCollision override the default, receiving both tags and the constructor', () => {
      const firstName = freshName();
      const secondName = freshName();
      class SharedCtor extends HTMLElement {}
      const onCollision = vi.fn();

      defineElement(firstName, SharedCtor);
      expect(() => defineElement(secondName, SharedCtor, { onCollision })).not.toThrow();

      expect(onCollision).toHaveBeenCalledWith(secondName, SharedCtor, firstName);
      expect(customElements.get(secondName)).toBeUndefined();
    });

    it('still allows true idempotent re-registration (same name, same ctor) after the ctor is already known under that same name', () => {
      const name = freshName();
      class SharedCtor extends HTMLElement {}
      const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});

      defineElement(name, SharedCtor);
      defineElement(name, SharedCtor); // same tag, same ctor — must stay a silent no-op

      expect(customElements.get(name)).toBe(SharedCtor);
      expect(warn).not.toHaveBeenCalled();
      warn.mockRestore();
    });
  });
});

describe('tag', () => {
  it('resolves a local name under the current prefix, defaulting to sb', () => {
    expect(tag('toaster')).toBe('sb-toaster');
  });

  it('reflects a bootstrap-time prefix override for subsequent calls', () => {
    configureTagPrefix('acme');
    expect(tag('toaster')).toBe('acme-toaster');
  });
});

describe('prefix is a single source of truth', () => {
  it('lets two prefixes register the same local name as distinct custom elements side by side', () => {
    class CtorA extends HTMLElement {}
    class CtorB extends HTMLElement {}
    const localName = `widget-${tagSeq++}`;

    configureTagPrefix('prefix-a');
    const nameA = tag(localName);
    defineElement(nameA, CtorA);

    configureTagPrefix('prefix-b');
    const nameB = tag(localName);
    defineElement(nameB, CtorB);

    expect(nameA).toBe(`prefix-a-${localName}`);
    expect(nameB).toBe(`prefix-b-${localName}`);
    expect(nameA).not.toBe(nameB);
    expect(customElements.get(nameA)).toBe(CtorA);
    expect(customElements.get(nameB)).toBe(CtorB);
  });
});

describe('defineElement name type', () => {
  it('rejects a name without a dash at compile time, which the registry would reject at run time', () => {
    class NoDash extends HTMLElement {}
    // @ts-expect-error a custom-element name needs a dash
    expect(() => defineElement('counter', NoDash)).toThrow();
    expect(customElements.get('counter')).toBeUndefined();
  });
});
