// What a contained render error is reported to (ADR-0045 §6). `define-view-element.ts` catches the throw and
// renders the fallback; this module says so, in every build: the console and the application's handlers.
//
// The handlers live under a `Symbol.for` key on `globalThis` and not in this module, because
// `@statebloom/testing` has no dependency on this package and its `mount()` has to fail on a contained error.
// It adds its own handler to the same set (`packages/testing/src/render-errors.ts`).

import { RENDER_ERROR_CONTAINED } from './diagnostic-registry.js';
import { emitDiagnostic } from './diagnostics.js';
import { unowned, untrack, type Dispose } from './signals.js';

type RenderErrorHandler = (error: unknown, element: HTMLElement) => void;

const HANDLERS_KEY = Symbol.for('statebloom.render-error-handlers');

/** Created on first use, so that importing the package has no effect. */
function handlers(): Set<RenderErrorHandler> {
  const scope = globalThis as { [HANDLERS_KEY]?: Set<RenderErrorHandler> };
  return (scope[HANDLERS_KEY] ??= new Set());
}

/**
 * Send every render error that an element contained to `handler`, for an application's error reporting.
 * Call it once, where the application starts. `error` is what `template()`, `state()` or a controller of the
 * update threw, `element` the element that shows its `fallback` now. The error is in the console already,
 * with its code. Returns a function that removes the handler.
 *
 * ```ts
 * onRenderError((error, element) => report(error, { tag: element.localName }));
 * ```
 */
export function onRenderError(handler: (error: unknown, element: HTMLElement) => void): Dispose {
  // A wrapper per call, so that removing one registration never removes another of the same function.
  const entry: RenderErrorHandler = (error, element) => handler(error, element);
  handlers().add(entry);
  return () => {
    handlers().delete(entry);
  };
}

/** Report `error`, which `element` contained: `failed` threw, and the element renders `shown` now. */
export function reportRenderError(
  error: unknown,
  element: HTMLElement,
  failed: string,
  shown: string
): void {
  emitDiagnostic(
    {
      code: RENDER_ERROR_CONTAINED.code,
      message: `<${element.localName}>: ${failed} threw, so the element shows ${shown}: ${String(error)} See: ${RENDER_ERROR_CONTAINED.url}.`,
      nodeName: element.localName,
      severity: 'error',
    },
    // With the error itself, for its stack.
    (message) => console.error(message, error)
  );
  // The caller may be inside a render effect, which must not subscribe to what a handler reads nor own an
  // effect it creates.
  untrack(() =>
    unowned(() => {
      for (const handler of handlers()) {
        try {
          handler(error, element);
        } catch (handlerError) {
          // The write that caused the render has to return. The page's own error handler gets it.
          queueMicrotask(() => {
            throw handlerError;
          });
        }
      }
    })
  );
}
