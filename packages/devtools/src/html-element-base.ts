// Node-safe base for the three overlay element classes. A bare `class X extends HTMLElement`
// evaluates `HTMLElement` when its module is evaluated, so merely importing this package in Node
// (SSR, a unit-test runner that imports it statically) would throw `ReferenceError: HTMLElement is
// not defined`. Extending this defers that failure to instantiation, which needs a real DOM anyway.
// A mirror of `@statebloom/view`'s unexported `html-element-base.ts` (and `@statebloom/ui`'s copy):
// exporting the runtime one would widen the frozen public surface, so each package keeps
// its own two-line copy. Change all three together.
export const HTMLElementBase: typeof HTMLElement =
  typeof HTMLElement === 'undefined' ? (class {} as unknown as typeof HTMLElement) : HTMLElement;
