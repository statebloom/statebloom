// The render errors that `defineView` elements contain, read without a dependency on `@statebloom/view`: every
// copy of it reports them to the handlers in one set on `globalThis` (`packages/view/src/render-errors.ts`).
const HANDLERS_KEY = Symbol.for('statebloom.render-error-handlers');

type RenderErrorHandler = (error: unknown, element: HTMLElement) => void;

/** Call `handler` for every contained render error until the returned function is called. */
export function watchRenderErrors(handler: RenderErrorHandler): () => void {
  const scope = globalThis as { [HANDLERS_KEY]?: Set<RenderErrorHandler> };
  const handlers = (scope[HANDLERS_KEY] ??= new Set());
  handlers.add(handler);
  return () => {
    handlers.delete(handler);
  };
}
