// Custom-element registration guard and tag prefix, per ADR-0006 §2 ("The default is a configurable
// prefix and a registration guard"). `customElements.define` writes to the one global registry and
// throws `NotSupportedError` on a second `define` of a held tag. `defineElement` is the single
// registration path in this repo (used by `defineView` and the form elements): one idempotent,
// collision-aware function, plus the prefix resolver `tag()` that keeps the tag namespace a single
// source of truth.
//
// Design decision: `name` is the fully-qualified tag (`'sb-crew-form'` or `tag('toaster')`'s
// output), never a bare local name. `tag()` is a pure naming helper and never calls
// `customElements.define`.
//
// Multi-instance / multi-version behavior (ADR-0006 §2):
//   1. Collisions fail loud in dev/test and soft in production. A tag already held by a different
//      constructor throws by default in dev/test; in production the default warns and keeps the
//      first registration. The second constructor never backs the tag in either case. Pass an
//      `onCollision` to pin either behavior (see {@link DefineElementOptions});
//      `define-element.test.ts` exercises both defaults. The same constructor again is a no-op.
//   2. One prefix per page. `setTagPrefix` sets one process-wide prefix at bootstrap; there
//      is no prefix per application instance. Instances from one bundle share this module and register the
//      same tags. Two separately bundled versions each own a prefix and must be configured to differ
//      out of band: the default `sb` is the same for everyone. One version loaded as two module
//      copies takes the collision path; dedupe the dependency.
//
// HMR, per-instance prefixes and other rejected alternatives: packages/view/DESIGN.md,
// `define-element.ts`.
import { CUSTOM_ELEMENT_REGISTRATION_SAFETY } from './diagnostic-registry.js';

/** Optional collision hook for {@link defineElement}. Defaults to fail-loud-dev/fail-soft-prod (see
 * {@link defaultOnCollision} and ADR-0006 §2 on the collision default). Override it when
 * a host wants structured logging instead of a console message/thrown error (e.g. routing through
 * its own telemetry), or to pin either behavior regardless of environment (always throw, or always
 * warn-and-keep-first). Never called for a not-yet-registered tag, or for a re-registration of the
 * same constructor under the same tag (the first is a registration and the second a silent no-op;
 * neither is a collision).
 *
 * The optional third parameter is populated only for the mirror collision direction: the same
 * constructor already registered under a different tag (`existingTagForCtor`) than the one just
 * requested (`name`). It is omitted for the same-name-different-constructor direction, so an
 * `onCollision` written against the two-parameter signature compiles and behaves the same
 * (TypeScript lets a callback with fewer declared parameters satisfy a type with more, the same
 * rule that lets `array.forEach((item) => ...)` skip the index/array parameters). */
export interface DefineElementOptions {
  onCollision?: (
    name: string,
    existingCtor: CustomElementConstructor,
    existingTagForCtor?: string
  ) => void;
}

// The default collision handler follows the repo-wide per-row-validation
// fail-loud-dev/fail-soft-prod posture (the same split as `icon.ts`): dev/test
// throws immediately (an unexpected collision there is always a real bug; ADR-0006 §2
// records why HMR needs no exception), and production warns and keeps the first registration (a
// collision never crashes a production render). It also handles the mirror of the same-name
// collision: the same constructor already registered under a different tag (`existingTagForCtor`).
// The Custom Elements spec forbids binding one constructor to two tags, and `customElements.define`
// throws a raw, unhelpful `NotSupportedError` for it. When `existingTagForCtor` is present, the
// message names both tags and the constructor, on the same dev-throws/prod-warns policy. The doc
// anchor appears in both dev-throw messages below but not in the prod `console.warn` messages,
// which an operator reads in a log rather than an author fixing their code.

/** The error of a collision in dev/test. */
function collisionError(
  name: string,
  existingCtor: CustomElementConstructor,
  existingTagForCtor?: string
): Error {
  if (existingTagForCtor !== undefined) {
    return new Error(
      `[${CUSTOM_ELEMENT_REGISTRATION_SAFETY.code}] defineElement: this constructor (${existingCtor.name}) is ` +
        `already registered as "${existingTagForCtor}"; cannot also register it as "${name}". The ` +
        'Custom Elements spec forbids registering one constructor under two tag names. Fix: ' +
        'define a subclass for the second tag, or pass an onCollision option to override this ' +
        `fail-loud default if this is expected. See: ${CUSTOM_ELEMENT_REGISTRATION_SAFETY.url}.`
    );
  }
  return new Error(
    `[${CUSTOM_ELEMENT_REGISTRATION_SAFETY.code}] defineElement: "${name}" is already registered with a ` +
      'different constructor. This is a registration collision, not a hot-reload no-op (a ' +
      'hot-reload of this exact module re-runs with the SAME constructor and is a silent ' +
      'no-op). Fix: give each component its own tag name, or pass an onCollision option to ' +
      `override this fail-loud default if this collision is expected. See: ${CUSTOM_ELEMENT_REGISTRATION_SAFETY.url}.`
  );
}

const defaultOnCollision = (
  name: string,
  existingCtor: CustomElementConstructor,
  existingTagForCtor?: string
): void => {
  // `isProductionEnvironment()` written out: a bundler folds this read here, and so drops the text of the
  // error from a production bundle. It does not fold the result of a call.
  let error: Error | undefined;
  try {
    if (process.env.NODE_ENV !== 'production') {
      error = collisionError(name, existingCtor, existingTagForCtor);
    }
  } catch {
    // A page with no `process`: the development posture.
    error = collisionError(name, existingCtor, existingTagForCtor);
  }
  if (error !== undefined) throw error;
  console.warn(
    existingTagForCtor === undefined
      ? `defineElement: "${name}" is already registered with a different constructor; ` +
          'keeping the existing registration.'
      : `defineElement: this constructor (${existingCtor.name}) is already registered as ` +
          `"${existingTagForCtor}"; cannot also register it as "${name}". Keeping the existing ` +
          'registration.'
  );
};

// `customElements` maps tag -> constructor (`customElements.get`) but has no reverse lookup, so the
// mirror direction (same constructor, second tag) can only be detected by this module recording
// every tag it has registered a constructor under. A `WeakMap`, even though registered
// custom-element classes usually live as long as the page: it avoids pinning a constructor in
// memory if a module is unloaded or replaced without a page reload, which is not this module's
// concern to prevent.
const registeredTagByCtor = new WeakMap<CustomElementConstructor, string>();

/**
 * The single authority for registering a custom element. Idempotent (re-defining the exact same
 * `(name, ctor)` pair, e.g. hot reload re-running the same registration code, is a no-op) and
 * collision-aware in both directions:
 *  - a different constructor already holding `name` (same tag, different ctor), or
 *  - `ctor` already registered under a different tag than `name` (same ctor, different tag). The
 *    Custom Elements spec forbids this, so unguarded, `customElements.define` would throw its own
 *    opaque `NotSupportedError`.
 *
 * Both directions throw in dev/test (the default; see {@link defaultOnCollision}) or warn-and-no-op
 * in production. Pass `onCollision` to override either behavior explicitly.
 *
 * Without a custom-element registry (SSR, a node test environment) there is nothing to register
 * into, so this is a no-op, and a module that registers at import time still imports.
 */
export function defineElement(
  name: `${string}-${string}`,
  ctor: CustomElementConstructor,
  opts?: DefineElementOptions
): void {
  if (typeof customElements === 'undefined') return;
  const existing = customElements.get(name);
  if (existing === undefined) {
    const existingTagForCtor = registeredTagByCtor.get(ctor);
    if (existingTagForCtor !== undefined) {
      // Necessarily a different tag than `name`: had it been the same tag,
      // `customElements.get(name)` above would have returned `ctor` and `existing` would not be
      // undefined. Route to the collision handler rather than calling the native `define`, which
      // would throw `NotSupportedError` raw and uncaught.
      (opts?.onCollision ?? defaultOnCollision)(name, ctor, existingTagForCtor);
      return;
    }
    customElements.define(name, ctor);
    registeredTagByCtor.set(ctor, name);
    return;
  }
  if (existing === ctor) {
    registeredTagByCtor.set(ctor, name); // it may have been defined without this function
    return;
  }
  (opts?.onCollision ?? defaultOnCollision)(name, existing);
}

/** The tag `ctor` is registered under. Registers it as `tag(localName)` when it has none, so a
 * factory can be called without a `defineX()` first. */
export function registeredTag(
  ctor: CustomElementConstructor,
  localName: string
): `${string}-${string}` {
  const existing = registeredTagByCtor.get(ctor);
  if (existing !== undefined) return existing as `${string}-${string}`;
  const name = tag(localName);
  defineElement(name, ctor);
  return name;
}

/** The tag prefix used by {@link tag} until {@link setTagPrefix} is called (ADR-0006 §2). */
export const DEFAULT_TAG_PREFIX = 'sb';

// Module-level source of truth for the current prefix (ADR-0006 §2), so two versions can coexist
// under distinct prefixes. `setTagPrefix` is the only way to change it.
let currentTagPrefix: string = DEFAULT_TAG_PREFIX;

/**
 * Bootstrap-time override of the tag prefix {@link tag} resolves against. The only supported way to
 * change the prefix; there is no other configuration path. Intended to be called once, early, by
 * the application; calling it again (e.g. in tests) changes the prefix for subsequent {@link
 * tag} calls.
 *
 * Scope: this is process-/module-wide; there is no prefix per application instance. All instances
 * sharing one loaded copy of this module share one prefix (and are the same component version, so
 * they want the same tags). Two different versions on one page are isolated only if each bundle's
 * own copy of this function picks a different prefix at its own bootstrap, an out-of-band
 * coordination contract this API cannot enforce. See packages/view/DESIGN.md for the multi-version
 * reasoning and why there is no per-instance prefix option.
 */
export function setTagPrefix(prefix: string): void {
  currentTagPrefix = prefix;
}

/**
 * Read the tag prefix {@link tag} currently resolves against: {@link DEFAULT_TAG_PREFIX} until a
 * host calls {@link setTagPrefix}. A read-only accessor over the module-private
 * `currentTagPrefix`: tooling that must reason about the tag namespace at call time (e.g. the dev
 * unregistered-element check in `define-unregistered-element-check.ts`, which needs the reconfigured
 * prefix) reads it here rather than duplicating the `'sb'` literal.
 */
export function getTagPrefix(): string {
  return currentTagPrefix;
}

/**
 * Resolve a bare local name (e.g. `'toaster'`) to the fully-qualified custom-element tag under the
 * current prefix (e.g. `'sb-toaster'`). A pure naming helper: it does not call
 * `customElements.define`; pass its output to {@link defineElement} (or `defineView`'s `tag`
 * option).
 * Templates should resolve tags through this function rather than bare string literals, so the prefix
 * stays a single source of truth. Every `defineX()` factory in `@statebloom/view` and
 * `@statebloom/ui` resolves its default tag (or compound prefix) through this resolver / {@link
 * getTagPrefix} at call time, so `setTagPrefix()` before `defineX()` renames the whole
 * family. The return type is the template-literal shape the factories' `tag` parameters accept.
 */
export function tag(localName: string): `${string}-${string}` {
  return `${currentTagPrefix}-${localName}`;
}
