// The production gate and loader for scheduled-render spans (`flush-trace-impl.ts`). Internal: not
// on the barrel or any `exports` entry. Hosts read `flushTracer` and trace nothing while it is
// `undefined`.
//
// The span code is the only part of this package that imports `@statebloom/observe` (and through
// it `@statebloom/core`), so it is loaded with a dynamic import, inside a bare
// `process.env.NODE_ENV !== 'production'` branch in a `try`, for the reasons given at
// `define-view-element.ts`'s top-level read window (only the bare expression folds in a production
// bundle, and a `typeof process` guard would switch the spans off in Vite's dev server):
//   - production bundle: the branch folds and the import goes with it, so neither the span code
//     nor observe is in the bundle (`flush-trace.prod-bundle.node.test.ts`);
//   - no `process` at all (an unbundled import map): no dev/production signal, no spans, and
//     nothing is loaded, so such a page maps neither package (`index.import-map.node.test.ts`);
//   - anywhere else (a development bundle, Vite's dev server, Node): the import starts when this
//     module is evaluated, that is when a render host is first imported, and `flushTracer` is set
//     when it settles: after the synchronous evaluation of the importing modules, once the module
//     has been fetched where it is a separate file. An update scheduled before then renders
//     untraced, so its `view:flush` and `view:commit` spans are lost; every later one is traced
//     (`flush-trace.test.ts`).
import type { FlushTracer } from './flush-trace-types.js';

export let flushTracer: FlushTracer | undefined;
try {
  if (process.env.NODE_ENV !== 'production') {
    void import('./flush-trace-impl.js').then((impl) => {
      flushTracer = impl.flushTracer;
    });
  }
} catch (error) {
  if (typeof process !== 'undefined' || (error as Error | null)?.name !== 'ReferenceError') {
    throw error;
  }
}
