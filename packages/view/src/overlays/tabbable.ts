// Which elements Tab reaches, for the overlays that place or move focus themselves: the modal
// overlay's initial focus and the order its focus trap moves through (`tabOrder`, `nextTabStop`),
// and the popover's initial focus. `tabOrder`
// is also on `overlays/index.ts`, for elements of other packages; the rest is internal.
//
// A selector alone cannot answer it. `input:not([disabled])` matches `<input type="hidden">`, and no
// selector sees `tabindex="-1"` on a native control, a `hidden`, `display: none` or closed
// `<details>` subtree, or an `inert` ancestor. So a broad selector finds the candidates and
// {@link isTabbable} tests each one.

// Elements that can be Tab stops without a `tabindex`, plus any element with one.
const CANDIDATES =
  'a[href], area[href], audio[controls], button, iframe, input, select, summary, textarea, video[controls], [contenteditable], [tabindex]';

/**
 * Whether `element` is a Tab stop: its `tabIndex` is 0 or more (an editing host counts as 0), it is
 * enabled, it is neither `<input type="hidden">` nor inside an `inert` subtree, and it is rendered and
 * visible (`checkVisibility()`, which is false inside `hidden`, `display: none`, a closed
 * `<details>` and `visibility: hidden`).
 *
 * `checkVisibility()` is Baseline widely available; the check only skips it in the DOM test
 * environments (jsdom), which do not implement it.
 */
export function isTabbable(element: HTMLElement): boolean {
  // An editing host (`contenteditable` on an element whose parent is not editable) is a Tab stop
  // without a `tabindex`; engines disagree on the `tabIndex` they report for it.
  const editingHost =
    element.isContentEditable && element.parentElement?.isContentEditable !== true;
  const tabIndex = editingHost && !element.hasAttribute('tabindex') ? 0 : element.tabIndex;
  if (tabIndex < 0 || element.matches(':disabled') || element.closest('[inert]') !== null) {
    return false;
  }
  if (element.localName === 'input' && (element as HTMLInputElement).type === 'hidden') {
    return false;
  }
  return (
    typeof element.checkVisibility !== 'function' ||
    element.checkVisibility({ visibilityProperty: true })
  );
}

/** The Tab stops inside `root`, in document order. Positive `tabindex` values are not reordered. */
export function tabbableElements(root: ParentNode): HTMLElement[] {
  return Array.from(root.querySelectorAll<HTMLElement>(CANDIDATES)).filter(isTabbable);
}

/** The first Tab stop inside `root`, in document order, or `null`. */
export function firstTabbable(root: ParentNode): HTMLElement | null {
  for (const element of root.querySelectorAll<HTMLElement>(CANDIDATES)) {
    if (isTabbable(element)) return element;
  }
  return null;
}

// A radio button in a named group: the browser makes the whole group one Tab stop.
function radioGroupKey(element: HTMLElement): string | null {
  if (element.localName !== 'input') return null;
  const input = element as HTMLInputElement;
  return input.type === 'radio' && input.name !== '' ? input.name : null;
}

/**
 * The Tab stops inside `root` in the order sequential focus navigation visits them, for a trap that
 * moves focus itself rather than leaving Tab to the browser: elements with a positive `tabindex`
 * first, ascending (ties in document order), then the rest in document order. A named radio group
 * is one stop, as the browser makes it: its checked button, or with none checked its first button
 * (going forward) or its last (`backward`). Groups are told apart by form owner and name.
 */
export function tabOrder(root: ParentNode, backward = false): HTMLElement[] {
  const stops = tabbableElements(root);
  const groups = new Map<HTMLFormElement | null, Map<string, HTMLInputElement[]>>();
  for (const element of stops) {
    const name = radioGroupKey(element);
    if (name === null) continue;
    const input = element as HTMLInputElement;
    const byName = groups.get(input.form) ?? new Map<string, HTMLInputElement[]>();
    groups.set(input.form, byName);
    byName.set(name, [...(byName.get(name) ?? []), input]);
  }
  const representative = (input: HTMLInputElement): HTMLInputElement => {
    const group = groups.get(input.form)!.get(input.name)!;
    return group.find((radio) => radio.checked) ?? (backward ? group.at(-1)! : group[0]!);
  };
  const order = stops.filter(
    (element) =>
      radioGroupKey(element) === null || representative(element as HTMLInputElement) === element
  );
  const positive = order.filter((element) => element.tabIndex > 0);
  if (positive.length === 0) return order;
  // `Array.prototype.sort` is stable, so equal values keep document order.
  positive.sort((a, b) => a.tabIndex - b.tabIndex);
  return [...positive, ...order.filter((element) => !(element.tabIndex > 0))];
}

/**
 * The stop Tab (or Shift+Tab, `backward`) moves to from `active` within `stops` (a list from
 * {@link tabOrder}), wrapping from one end to the other. When `active` is not in the list (the
 * dialog itself, an element with `tabindex="-1"`, a radio the group's stop is not), it is the first
 * stop after `active` in document order, or the last before it, wrapping when there is none, which
 * is where the browser would go. `undefined` only for an empty list.
 */
export function nextTabStop(
  stops: readonly HTMLElement[],
  active: Element | null,
  backward: boolean
): HTMLElement | undefined {
  if (stops.length === 0) return undefined;
  const index = active === null ? -1 : stops.indexOf(active as HTMLElement);
  if (index !== -1) {
    return stops[(index + (backward ? -1 : 1) + stops.length) % stops.length];
  }
  if (active === null) return backward ? stops.at(-1) : stops[0];
  if (backward) {
    const before = stops.filter(
      (stop) => (active.compareDocumentPosition(stop) & Node.DOCUMENT_POSITION_PRECEDING) !== 0
    );
    return before.at(-1) ?? stops.at(-1);
  }
  return (
    stops.find(
      (stop) => (active.compareDocumentPosition(stop) & Node.DOCUMENT_POSITION_FOLLOWING) !== 0
    ) ?? stops[0]
  );
}
