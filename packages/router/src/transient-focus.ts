// Programmatic focus that leaves no permanent attribute behind. Shared by the route transition
// (focus into the new view) and the history navigator (focus the fragment target), so both move the
// sequential-focus starting point the same way.

/** Elements that are already keyboard-focusable, so injecting `tabindex="-1"` would remove them from
 * the tab order rather than add programmatic focusability. A link or a media element is one only
 * with `href` or `controls`: without, as in `<a name>`, `focus()` does nothing. */
const ALREADY_FOCUSABLE =
  '[tabindex], a[href], area[href], audio[controls], video[controls], button, details, iframe, ' +
  'input, select, summary, textarea';

function isAlreadyFocusable(el: HTMLElement): boolean {
  return el.matches(ALREADY_FOCUSABLE) || el.isContentEditable;
}

/**
 * Focus `el` without putting it in the tab order: `tabindex="-1"` is injected only when the element
 * is not already focusable, and removed again as soon as it loses focus, or at once when the element
 * refuses focus, as a hidden or inert one does. (Leaving it would make a
 * mouse click on the element focus it and paint a focus ring the consumer never asked for.)
 *
 * `preventScroll` is deliberate: scroll position belongs to the navigators' scroll-restoration
 * behavior. Letting `focus()` scroll would override a traversal's restored position, or scroll a
 * fragment target a second time.
 *
 * Returns the function that removes the injected attribute early (a no-op when none was injected),
 * for a caller whose target may be detached before it blurs.
 */
export function focusTransiently(el: HTMLElement): () => void {
  let undo = (): void => {};
  if (!isAlreadyFocusable(el)) {
    el.setAttribute('tabindex', '-1');
    undo = () => {
      el.removeAttribute('tabindex');
      el.removeEventListener('blur', undo);
    };
    el.addEventListener('blur', undo);
  }
  el.focus({ preventScroll: true });
  // Without focus there is no blur to wait for.
  if ((el.getRootNode() as Document | ShadowRoot).activeElement !== el) undo();
  return undo;
}
