// Shared by the tests of the elements that are declared with `declareElement()`.
import { render, type TemplateResult } from '@statebloom/view';

/** The end of this task, when every microtask and mutation observer has run. No clock is involved. */
export function taskEnd(): Promise<void> {
  const { promise, resolve } = Promise.withResolvers<void>();
  setTimeout(resolve, 0);
  return promise;
}

/** The markup in `element` without comments: those of lit-html differ from render to render. */
export function markupOf(element: Element): string {
  const copy = element.cloneNode(true) as Element;
  const comments = document.createTreeWalker(copy, NodeFilter.SHOW_COMMENT);
  const found: Node[] = [];
  while (comments.nextNode() !== null) found.push(comments.currentNode);
  for (const comment of found) comment.parentNode!.removeChild(comment);
  return copy.innerHTML;
}

/** `template` in a new element of the page. */
export function renderInto(template: TemplateResult): HTMLElement {
  const host = document.createElement('div');
  document.body.append(host);
  render(template, host);
  return host;
}
