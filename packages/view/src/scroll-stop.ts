// Keyboard access to a scroll container whose content may hold nothing focusable (WCAG 2.1.1): the
// content of a popover and of an overlay, and the panes of a resizable. Internal: not re-exported
// from the package barrel.
import type { Dispose } from './signals.js';

const SCROLLS = /auto|scroll/;

/** The boxes under `element` whose size tells that its content changed size. A child with
 * `display: contents` has no box, so its own children stand for it. */
function boxesOf(element: Element): Element[] {
  return [...element.children].flatMap((child) =>
    getComputedStyle(child).display === 'contents' ? boxesOf(child) : [child]
  );
}

/**
 * Makes `element` a Tab stop (`tabindex="0"`) while its content overflows it and it scrolls, on
 * either axis, so the arrow keys can scroll it. A stop needs a role to be announced, so an element
 * without one also becomes a `group`. An authored `tabindex` or `role` is left alone, and a focused
 * element keeps its stop. `scroller` names the box that scrolls, where that is a box around
 * `element` and not `element` itself. The returned function stops watching and removes what was
 * written.
 *
 * It looks once when called, so the stop is there to take focus in the same task. After that it
 * watches the size of `element`, of the boxes of its content and of the scroller, and which nodes and
 * text it holds.
 */
export function watchScrollStop(
  element: HTMLElement,
  scroller: () => HTMLElement = () => element
): Dispose {
  if (typeof ResizeObserver === 'undefined') return () => {};
  const written: string[] = [];
  const clear = (): void => {
    for (const name of written.splice(0)) element.removeAttribute(name);
  };

  const update = (): void => {
    const box = scroller();
    const { overflowX, overflowY } = getComputedStyle(box);
    const scrolls =
      (box.scrollHeight > box.clientHeight && SCROLLS.test(overflowY)) ||
      (box.scrollWidth > box.clientWidth && SCROLLS.test(overflowX));
    if (scrolls) {
      if (element.hasAttribute('tabindex')) return;
      element.tabIndex = 0;
      written.push('tabindex');
      if (element.hasAttribute('role')) return;
      element.setAttribute('role', 'group');
      written.push('role');
    } else if (!element.matches(':focus')) {
      clear();
    }
  };
  const sizes = new ResizeObserver(update);
  // Observing afresh reports once after the next layout, so changed text counts too.
  const watch = (): void => {
    sizes.disconnect();
    for (const box of new Set([element, scroller(), ...boxesOf(element)])) sizes.observe(box);
  };
  const content = new MutationObserver(watch);
  content.observe(element, {
    attributeFilter: ['data-overlay-stacked'],
    characterData: true,
    childList: true,
    subtree: true,
  });
  watch();
  update();

  return () => {
    sizes.disconnect();
    content.disconnect();
    clear();
  };
}
