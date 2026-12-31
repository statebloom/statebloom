// What `rejectNotice()` and `conflictNotice()` share: a list of notices, each of which the user resolves
// with a button. A new notice is announced once, and focus moves on from a resolved one.
//
// State without a component: both need the previous render's list. It is kept per rendered container in a
// `WeakMap`, read through a `ref` callback; lit calls a new callback on every render (as `button()`'s
// `attrs` relies on), and calls the previous one with `undefined` when the container leaves the document.
import { announce } from '@statebloom/view/announcer';

/** The attributes a kind of notice list marks its parts with. */
interface NoticeParts {
  /** On each item, with its id. */
  readonly item: string;
  /** On the container. */
  readonly root: string;
}

/** Where focus goes when the last notice is resolved. */
type ReturnFocus = (() => HTMLElement | null | undefined) | undefined;

interface NoticeState {
  /** The ids of the last render, in order. */
  ids: readonly string[];
  /** The notice the user resolved, until a render no longer lists it. */
  resolving: { readonly id: string; readonly next: string | undefined } | undefined;
}

const noticeStates = new WeakMap<Element, NoticeState>();
// Ids whose action is running, so a second activation does not run it twice.
const inFlight = new Set<string>();

function focusAfterResolve(
  { item }: NoticeParts,
  root: HTMLElement,
  next: string | undefined,
  returnFocus: ReturnFocus
): void {
  const active = root.ownerDocument.activeElement;
  // The user moved focus to something still on the page while the action ran: leave it there.
  if (active !== null && active !== root.ownerDocument.body && active.isConnected) return;
  // A container the application removed still holds its last notices, which cannot take focus.
  const items = root.isConnected ? [...root.querySelectorAll<HTMLElement>(`[${item}]`)] : [];
  const target =
    items.find((it) => it.getAttribute(item) === next) ?? items[0] ?? returnFocus?.() ?? root;
  if (target.isConnected) target.focus();
}

/** The `ref` callback of the container that lists the notices `ids`. */
export function trackNotices(
  parts: NoticeParts,
  ids: readonly string[],
  announcement: (added: number) => string,
  returnFocus: ReturnFocus
): (element?: Element) => void {
  let tracked: HTMLElement | undefined;
  return (node) => {
    if (node === undefined) {
      // lit calls the previous render's callback with `undefined` before calling this render's;
      // the container left the document only if it is still out of it once the render is done.
      const left = tracked;
      if (left === undefined) return;
      queueMicrotask(() => {
        const state = noticeStates.get(left);
        if (left.isConnected || state?.resolving === undefined) return;
        state.resolving = undefined;
        focusAfterResolve(parts, left, undefined, returnFocus);
      });
      return;
    }
    // The ref sits on the template's own <div>.
    const element = node as HTMLElement;
    tracked = element;
    const state: NoticeState = noticeStates.get(element) ?? { ids: [], resolving: undefined };
    noticeStates.set(element, state);
    const before = new Set(state.ids);
    const added = ids.filter((id) => !before.has(id)).length;
    state.ids = ids;
    if (added > 0) announce(announcement(added));
    const { resolving } = state;
    if (resolving !== undefined && !ids.includes(resolving.id)) {
      state.resolving = undefined;
      // The ref runs before the list below it is committed; focus once the render is done.
      queueMicrotask(() => focusAfterResolve(parts, element, resolving.next, returnFocus));
    }
  };
}

/** Runs `action`, the choice the user made with the button of `event` in the notice `id`. */
export async function resolveNotice(
  { root: rootAttribute }: NoticeParts,
  event: Event,
  id: string,
  action: () => Promise<void>
): Promise<void> {
  if (inFlight.has(id)) return;
  const root = (event.currentTarget as Element | null)?.closest(`[${rootAttribute}]`);
  const state = root ? noticeStates.get(root) : undefined;
  if (state !== undefined) {
    const at = state.ids.indexOf(id);
    state.resolving = { id, next: state.ids[at + 1] ?? state.ids[at - 1] };
  }
  inFlight.add(id);
  try {
    await action();
  } catch (error) {
    if (state?.resolving?.id === id) state.resolving = undefined;
    throw error;
  } finally {
    inFlight.delete(id);
  }
}
