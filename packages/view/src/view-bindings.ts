// What a `watch()` binding (`watch.ts`) needs of the element that rendered it, and the other way round.
// A module of its own, so that an element does not load the directive.
import type { RenderOptions } from 'lit-html';
import type { UpdateScheduler } from './reactive-controller.js';

/** What an element passes to `render()`, which lit-html hands to every part below. */
export interface ViewRenderOptions extends RenderOptions {
  /** Puts off a write to the DOM, as the element does for its own commits. */
  readonly schedule?: UpdateScheduler;
  /** The element whose connection its bindings follow. `requestUpdate` renders it again after one failed. */
  readonly view?: HTMLElement & { requestUpdate?(): void };
}

/** A binding with a subscription of its own. */
export interface ViewBinding {
  pause(): void;
  resume(): void;
}

/**
 * The bindings each element rendered. Not lit-html's `setConnected()` on the element's root: that would
 * also tell every `ref`, which then loses its element whenever the view is moved or removed.
 */
const bindingsOf = new WeakMap<object, Set<ViewBinding>>();

export function addBinding(view: object, binding: ViewBinding): void {
  const bindings = bindingsOf.get(view);
  if (bindings === undefined) bindingsOf.set(view, new Set([binding]));
  else bindings.add(binding);
}

export function removeBinding(view: object, binding: ViewBinding): void {
  bindingsOf.get(view)?.delete(binding);
}

/** End the subscriptions of what `view` rendered: it left the document. */
export function pauseBindings(view: object): void {
  for (const binding of bindingsOf.get(view) ?? []) binding.pause();
}

/** Subscribe again the bindings that the render after a reconnect did not reach. */
export function resumeBindings(view: object): void {
  for (const binding of bindingsOf.get(view) ?? []) binding.resume();
}
