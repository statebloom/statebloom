// The two error classes `defineView` elements throw (`define-view.ts` re-exports both; they live
// here so the element and attribute modules can construct them without an import cycle), plus
// `MountHost`'s loop-guard error (here so the root entry can export it without pulling
// `MountHost` into its module graph).

import { DEFINE_VIEW_FLUSH_LOOP, MOUNT_HOST_FLUSH_LOOP } from './diagnostic-registry.js';

/** Thrown when `MountHost`'s re-entrant flush drain exceeds its iteration cap without settling: a
 * controller is almost certainly requesting an update unconditionally rather than in response to an
 * actual state change. Lit reports this with a dev warning; here it is a hard error since there is
 * no defined recovery from a synchronous loop that never stops. */
export class MountHostFlushLoopError extends Error {
  constructor(message: string) {
    super(`[${MOUNT_HOST_FLUSH_LOOP.code}] ${message} See: ${MOUNT_HOST_FLUSH_LOOP.url}.`);
    this.name = 'MountHostFlushLoopError';
  }
}

/** Thrown when the render effect's re-entrant drain loop exceeds
 * {@link MAX_RENDER_FLUSH_ITERATIONS} without settling: the `defineView` counterpart of
 * `MountHost`'s `MountHostFlushLoopError`. A distinct class rather than a reuse of
 * `MountHostFlushLoopError`, whose name would misattribute the source to a `MountHost`: a
 * `defineView` element and a `MountHost` are two separate `ReactiveControllerHost` implementations,
 * and a loop-guard error must name the host that looped so the diagnostic points at the right code.
 * Like its `MountHost` sibling this is a hard error and never a dev warning: there is no defined
 * recovery from a synchronous drain that never stops. */
export class DefineViewFlushLoopError extends Error {
  constructor(message: string) {
    super(`[${DEFINE_VIEW_FLUSH_LOOP.code}] ${message} See: ${DEFINE_VIEW_FLUSH_LOOP.url}.`);
    this.name = 'DefineViewFlushLoopError';
  }
}

/**
 * Thrown in dev/test when an attribute-backed prop declared via {@link ViewPropDeclaration} receives a
 * value its `parse`/`validate` rejects. The fail-loud half of the per-row-validation
 * posture, applied the same way as `define-element.ts`'s collision default and `icon.ts`'s
 * unregistered-icon-name default: dev/test surfaces the defect immediately and by name; production
 * (see `coerceDeclaredAttr`) falls back to the declared default and logs via `console.warn` instead
 * of throwing.
 */
export class DefineViewInvalidAttributeError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'DefineViewInvalidAttributeError';
  }
}
