// Speaks what a stateless template shows (`spinner.ts`, `empty-state.ts`). A live region inserted
// together with its text is often silent, so those templates are not live regions: a `ref` callback
// sends their rendered text to the shared `announce()` regions instead.
//
// State without a component: the text last spoken for an element is kept in a `WeakMap`, read through
// the `ref` callback lit calls on every render (see `sync-status.ts`), so a re-render with the same
// text is silent and a changed text is spoken. Rendered while it is hidden, an element is forgotten, so it
// is spoken again when it is shown again.
import { announce } from '@statebloom/view/announcer';

const spoken = new WeakMap<Element, string>();

/** What takes an element out of what a screen reader reads, so its text is not spoken either. */
const SILENT = '[aria-hidden="true"], [hidden], [inert]';

function announceContent(element: Element, parts: string | null): void {
  if (!element.isConnected) return;
  if (element.closest(SILENT)) {
    spoken.delete(element);
    return;
  }
  const sources = parts === null ? [element] : [...element.querySelectorAll(parts)];
  const text = sources
    .map((source) => source.textContent.replaceAll(/\s+/g, ' ').trim())
    .filter((part) => part !== '')
    .join(' ');
  if (spoken.get(element) === text) return;
  spoken.set(element, text);
  announce(text);
}

/** A `ref` callback that announces, politely, the text of the element, or of the descendants matching
 * the `parts` selector. */
export function announcesContent(parts: string | null = null): (element?: Element) => void {
  return (element) => {
    // Lit runs this before the element's children are rendered and, on a first render, before it is
    // in the document. A microtask later the render is done.
    if (element) queueMicrotask(() => announceContent(element, parts));
  };
}
