// Node-safe base for module-top-level `class X extends HTMLElementBase` declarations. A bare
// `class X extends HTMLElement` evaluates the `HTMLElement` identifier the moment its containing
// module is evaluated. In a DOM environment that is fine, but a Node-environment consumer that only
// imports the module (never instantiates the class) hits `ReferenceError: HTMLElement is not defined`
// at import time, before any guard in that consumer's own code gets a chance to run. Extending this
// instead defers that failure to actual instantiation (which requires a real DOM regardless), keeping
// "importable from Node" true for every root-barrel export — the invariant this package's
// signal/computed-only consumers rely on (see e.g.
// examples/devtools-demo/src/local-store-todo.test.ts, which imports `@statebloom/view` under Vitest's
// default `node` environment and never touches DOM at all).
//
// `packages/devtools/src/html-element-base.ts` is an intentional mirror of this file: this module is
// not on any of this package's `exports` entries, and exporting it would widen the frozen public
// surface, so `@statebloom/devtools` keeps its own two-line copy. Change both together.
export const HTMLElementBase: typeof HTMLElement =
  typeof HTMLElement === 'undefined' ? (class {} as unknown as typeof HTMLElement) : HTMLElement;
