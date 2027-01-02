// Shared popover show/hide and outside-pointer dismissal plumbing for the overlay primitives.
// Internal: not re-exported from `overlays/index.ts` or the package barrel; it is implementation
// detail of the overlay elements, not StateBloom public surface.

import { listenPress } from '../press-start.js';
import type { Dispose } from '../signals.js';
import { hasFocusIn } from './dismissable-layers.js';

type Showable = HTMLElement & { hidePopover: () => void; showPopover: () => void };

function isShowable(el: HTMLElement): el is Showable {
  return (
    'showPopover' in el &&
    typeof el.showPopover === 'function' &&
    'hidePopover' in el &&
    typeof el.hidePopover === 'function'
  );
}

/** Whether the browser shows `content` as a popover. */
const isShown = (content: HTMLElement): boolean =>
  isShowable(content) && content.matches(':popover-open');

/**
 * For a popup with the browser's own `popover` and `popovertarget`, which the user may have opened before
 * its element was defined: what has the focus in it, or `content` itself when nothing in it has. Null when it
 * is closed or the focus has gone to something outside `host`. Read before {@link initPopoverContent}, which
 * closes the popup; the element then opens it again as its own.
 */
export function openedNatively(host: HTMLElement, content: HTMLElement): HTMLElement | null {
  if (!isShown(content) || !hasFocusIn(host, host)) return null;
  const { activeElement } = content.getRootNode() as Document | ShadowRoot;
  return content.contains(activeElement) ? (activeElement as HTMLElement) : content;
}

const seqByPrefix = new Map<string, number>();

export interface InitPopoverContentOptions {
  /** ARIA role written onto the content, when the primitive owns one (`menu`, `tooltip`). */
  readonly role?: string;
  /** Seed `data-state="closed"` (default `true`). The popover primitive writes `data-state` only once
   * it first opens, so it opts out. */
  readonly seedState?: boolean;
}

/**
 * Put a popover content node into its closed initial state: an id (the caller's, or the next
 * `${idPrefix}-${n}`), the optional role, `popover="manual"` whatever mode the author wrote (the
 * primitives own dismissal, so the browser must not light-dismiss behind their back), `hidden`, and
 * `data-state="closed"`. Returns the id. Callers reset their own `open` flag alongside this so a
 * disconnect while open cannot leave it stale against the freshly-closed DOM.
 */
export function initPopoverContent(
  content: HTMLElement,
  idPrefix: string,
  options: InitPopoverContentOptions = {}
): string {
  if (!content.id) {
    const seq = (seqByPrefix.get(idPrefix) ?? 0) + 1;
    seqByPrefix.set(idPrefix, seq);
    content.id = `${idPrefix}-${seq}`;
  }
  if (options.role !== undefined) {
    content.setAttribute('role', options.role);
  }
  if (isShown(content)) content.hidePopover();
  if (content.getAttribute('popover') !== 'manual') content.setAttribute('popover', 'manual');
  content.hidden = true;
  if (options.seedState ?? true) {
    content.setAttribute('data-state', 'closed');
  }
  return content.id;
}

type NameAttribute = 'aria-label' | 'aria-labelledby';

/** The default name last written on each content node, to tell it from one the author set. */
const defaultNames = new WeakMap<
  HTMLElement,
  { readonly attribute: NameAttribute; readonly value: string }
>();

/**
 * Give popup content a default accessible name; an `aria-label`, `aria-labelledby` or `title` the
 * author set wins. Callers run it on connect and on every open, so an attribute the author adds later and an
 * owner whose text changed are both picked up.
 */
function setDefaultName(content: HTMLElement, attribute: NameAttribute, value: string): void {
  const previous = defaultNames.get(content);
  if (previous && content.getAttribute(previous.attribute) === previous.value) {
    content.removeAttribute(previous.attribute);
  }
  if (value === '') return;
  if (content.matches('[aria-label], [aria-labelledby], [title]')) return;
  content.setAttribute(attribute, value);
  defaultNames.set(content, { attribute, value });
}

/** {@link setDefaultName} from the owner's own `aria-labelledby` or `aria-label`; no name when both are
 * missing. */
export function nameFromOwner(content: HTMLElement, owner: HTMLElement): void {
  const labelledby = owner.getAttribute('aria-labelledby');
  if (labelledby) setDefaultName(content, 'aria-labelledby', labelledby);
  else setDefaultName(content, 'aria-label', owner.getAttribute('aria-label') ?? '');
}

/** {@link setDefaultName} from the trigger's whole name, its text included. The trigger
 * gets an id when it has none. `content` must have its own id already (see {@link initPopoverContent}). */
export function nameFromTrigger(content: HTMLElement, trigger: HTMLElement): void {
  // `aria-labelledby` is not followed twice, so pointing at such a trigger would lose its name.
  if (trigger.getAttribute('aria-labelledby')) {
    nameFromOwner(content, trigger);
    return;
  }
  if (!trigger.id) trigger.id = `${content.id}-trigger`;
  setDefaultName(content, 'aria-labelledby', trigger.id);
}

/**
 * Call the platform `showPopover`/`hidePopover` where it exists. Throws (already-open/closed,
 * unsupported state) are swallowed: callers keep visibility correct via `hidden` regardless, and
 * jsdom has no Popover API at all.
 */
export function togglePlatformPopover(content: HTMLElement, open: boolean): void {
  if (!isShowable(content)) return;
  try {
    if (open) content.showPopover();
    else content.hidePopover();
  } catch {
    // `hidden` (set by the caller) keeps the visible state right regardless.
  }
}

/** Open or close a popover content node: `data-state`, `hidden`, and the guarded platform call. */
export function setPopoverVisible(content: HTMLElement, open: boolean): void {
  content.setAttribute('data-state', open ? 'open' : 'closed');
  if (open) {
    content.hidden = false;
    togglePlatformPopover(content, true);
  } else {
    togglePlatformPopover(content, false);
    content.hidden = true;
  }
}

export interface OutsidePointerOptions {
  /** Listen in the capture phase (default `true`). */
  readonly capture?: boolean;
  /** Watch `mousedown` in place of the start of a press. */
  readonly event?: 'mousedown';
}

/**
 * Open-scoped outside-pointer dismissal: calls `onOutside` for every press in the document whose
 * target `isInside` rejects. Install on open, call the returned {@link Dispose} on close/disconnect.
 */
export function listenOutsidePointer(
  isInside: (target: Node) => boolean,
  onOutside: () => void,
  { capture = true, event }: OutsidePointerOptions = {}
): Dispose {
  const listener = (e: Event): void => {
    if (!isInside(e.target as Node)) onOutside();
  };
  if (event === undefined) return listenPress(document, listener, capture);
  document.addEventListener(event, listener, capture);
  return () => {
    document.removeEventListener(event, listener, capture);
  };
}
