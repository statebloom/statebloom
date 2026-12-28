/**
 * What a link to `#id` does on this page, without a navigation: under a `<base href>` that would load
 * another page, and browsers differ in whether it moves focus. An element that does not take focus is
 * scrolled to and focused with {@link focusTransiently}. Returns whether there is such an element.
 */
export function focusFragment(id: string): boolean {
  const target = document.getElementById(id);
  if (target === null) return false;
  const before = document.activeElement;
  target.focus();
  // Focus moved to the target, or to the control inside a field.
  if (document.activeElement !== before || before === target) return true;
  focusTransiently(target);
  target.scrollIntoView();
  return true;
}

/**
 * Focus `el` without scrolling. An element without a `tabindex` gets `tabindex="-1"` for as long as
 * it holds focus; removing the attribute while it is focused would drop focus again.
 */
export function focusTransiently(el: HTMLElement): void {
  if (el.hasAttribute('tabindex')) {
    el.focus({ preventScroll: true });
    return;
  }
  el.setAttribute('tabindex', '-1');
  el.focus({ preventScroll: true });
  if (document.activeElement === el) {
    el.addEventListener('blur', () => el.removeAttribute('tabindex'), { once: true });
  } else {
    el.removeAttribute('tabindex');
  }
}
