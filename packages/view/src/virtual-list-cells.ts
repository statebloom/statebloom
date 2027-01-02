// Controls inside the cells of `createVirtualList` (a button, link or field a `VirtualListColumn.cell` renders).
//
// The grid is one Tab stop, so these controls are kept out of the page's Tab order with
// `tabindex="-1"` until their cell is entered: `enterCell` (Enter or F2 on the active cell), or any
// other way focus gets there (a click, a script). While focus is in the cell its controls have their
// own `tabindex` back, so Tab moves among them and then out of the grid.
//
// Row hosts are recycled, so a control that has focus must never end up in another row: `renderRows`
// calls `releaseCell`, which gives focus back to the grid, before it puts another row in that host.
import { resolveTextDirection } from './text-direction.js';
import { hasHandleLast } from './virtual-list-scaffold.js';
import { columnOf, isShown } from './virtual-list-shown.js';
import { syncCursorReference, type VirtualListState } from './virtual-list-state.js';

/** The `tabindex` attribute each control had before the grid took it out of the Tab order. */
const parked = new WeakMap<Element, string | null>();

/** What can add a Tab stop to a rendered cell, or show that a component set `tabindex` itself. */
const OBSERVED: MutationObserverInit = {
  attributeFilter: ['tabindex', 'href', 'contenteditable', 'controls', 'disabled'],
  attributeOldValue: true,
  childList: true,
  subtree: true,
};

/** Stops the browser reports no `tabIndex` of 0 for. */
const IMPLICIT_STOP =
  '[contenteditable]:not([contenteditable="false"]), audio[controls], video[controls]';

/** Whether Tab stops at `el`, or at something in its (open) shadow root. */
function isTabStop(el: HTMLElement): boolean {
  if (el.tabIndex >= 0) return true;
  if (el.hasAttribute('tabindex')) return false;
  if (el.matches(IMPLICIT_STOP)) return true;
  return [...(el.shadowRoot?.querySelectorAll<HTMLElement>('*') ?? [])].some(isTabStop);
}

/** The cell `node` is or sits in, through any shadow root, or null when it is in no cell. */
function cellOf<Row>(s: VirtualListState<Row>, node: Node | null): HTMLElement | null {
  let at: Node | null | undefined = node;
  while (at) {
    // A row host also holds the template's marker comments.
    if (at.parentNode?.parentNode === s.layer)
      return at.nodeType === Node.ELEMENT_NODE ? (at as HTMLElement) : null;
    at = at.nodeType === Node.DOCUMENT_FRAGMENT_NODE ? (at as ShadowRoot).host : at.parentNode;
  }
  return null;
}

/** The focused element in the tree `container` is in. */
export function focusedIn(container: Element): Element | null {
  return (container.getRootNode() as Document | ShadowRoot).activeElement ?? null;
}

/** The focused element in the tree the grid is in. */
export function focusedElement<Row>(s: VirtualListState<Row>): Element | null {
  return focusedIn(s.container);
}

/** Whether the page has no focused element: the one that had focus was removed. */
export function focusIsNowhere<Row>(s: VirtualListState<Row>): boolean {
  const { activeElement, body } = s.container.ownerDocument;
  return activeElement === null || activeElement === body;
}

function focusGrid<Row>(s: VirtualListState<Row>): void {
  // Named again once the grid has focus: VoiceOver says nothing of an active cell that already was the
  // active descendant while focus was on a control inside it (#457).
  s.container.removeAttribute('aria-activedescendant');
  // Not scrolled to: the user may be scrolling away from the cursor row.
  s.container.focus({ preventScroll: true });
  syncCursorReference(s);
}

/** Take every control of `cell` out of the Tab order, unless the cell is the entered one. */
function parkControls<Row>(s: VirtualListState<Row>, cell: HTMLElement): void {
  if (cell === s.entered || cell.firstElementChild === null) return;
  for (const el of cell.querySelectorAll<HTMLElement>('*')) {
    // A component may render its shadow root later than its host.
    if (el.shadowRoot) s.cellObserver.observe(el.shadowRoot, OBSERVED);
    if (!isTabStop(el) || el.classList.contains('cell-editor')) continue;
    parked.set(el, el.getAttribute('tabindex'));
    el.setAttribute('tabindex', '-1');
  }
}

/** Give the controls of `cell` the `tabindex` they had. */
function unparkControls(cell: HTMLElement): void {
  for (const el of cell.querySelectorAll('*')) {
    const own = parked.get(el);
    if (own === undefined) continue;
    parked.delete(el);
    if (own === null) el.removeAttribute('tabindex');
    else el.setAttribute('tabindex', own);
  }
}

/** Watch the rendered cells for controls. */
export function observeCells<Row>(s: VirtualListState<Row>): void {
  s.cellObserver.observe(s.layer, OBSERVED);
}

/** The observer's callback: cells were rendered, or a component changed one. */
export function handleCellMutations<Row>(
  s: VirtualListState<Row>,
  records: readonly MutationRecord[]
): void {
  const cells = new Set<HTMLElement>();
  for (const { addedNodes, attributeName, oldValue, target } of records) {
    // The component itself wrote the -1 that was already there: it wants no Tab stop.
    if (
      attributeName === 'tabindex' &&
      oldValue === '-1' &&
      (target as Element).getAttribute('tabindex') === '-1'
    ) {
      parked.delete(target as Element);
    }
    for (const node of [target, ...addedNodes]) {
      const cell = cellOf(s, node);
      if (cell) cells.add(cell);
    }
  }
  for (const cell of cells) parkControls(s, cell);
  s.cellObserver.takeRecords(); // the writes above
  // The focused control was removed (its row re-rendered without it) or disabled: keep the user in
  // the grid rather than at the top of the page.
  if (
    s.entered !== null &&
    (focusIsNowhere(s) || focusedElement(s)?.matches(':disabled') === true)
  ) {
    closeCell(s);
    focusGrid(s);
  }
}

/** Handle the mutations the observer has not delivered yet, so `parked` is up to date. */
function flushMutations<Row>(s: VirtualListState<Row>): void {
  const records = s.cellObserver.takeRecords();
  if (records.length > 0) handleCellMutations(s, records);
}

/** Whether a header or body cell is pinned now, and so always in view. */
const isPinned = (cell: Element): boolean => (cell as HTMLElement).style.position === 'sticky';

/**
 * Tell the browser that the pinned columns cover `covered` pixels, and `coveredEnd` at the end edge, so that what it scrolls into view by itself,
 * as a control that gets focus or a character, is clear of them. Not while a pinned cell has focus in it: that
 * lies there, and the browser would scroll to get it out.
 */
export function reserveEdge<Row>(
  s: VirtualListState<Row>,
  covered = s.columnEdges?.covered ?? 0,
  coveredEnd = s.columnEdges?.coveredEnd ?? 0
): void {
  if (s.pinnable === 0 && !hasHandleLast(s.columns)) return;
  const edited = s.editing.peek()?.columnKey;
  const used = s.entered ?? s.header.children[s.columns.findIndex(({ key }) => key === edited)];
  const reserve = (width: number): string =>
    width > 0 && !(used && isPinned(used)) ? `${width}px` : '';
  const { style } = s.container;
  style.scrollPaddingInlineStart = reserve(covered);
  style.scrollPaddingInlineEnd = reserve(coveredEnd);
}

function openCell<Row>(s: VirtualListState<Row>, cell: HTMLElement): void {
  flushMutations(s);
  s.entered = cell;
  reserveEdge(s);
  unparkControls(cell);
  s.cellObserver.takeRecords();
}

function closeCell<Row>(s: VirtualListState<Row>): void {
  const cell = s.entered;
  if (cell === null) return;
  s.entered = null;
  reserveEdge(s);
  s.keptRows = -Infinity;
  flushMutations(s);
  parkControls(s, cell);
  s.cellObserver.takeRecords();
}

/** Focus landed on something in the rows (a capture listener on the row layer). */
export function handleCellFocus<Row>(s: VirtualListState<Row>, e: FocusEvent): void {
  const cell = s.editing.peek() === null ? cellOf(s, e.target as Node) : null;
  if (cell === s.entered) return;
  closeCell(s);
  if (cell) openCell(s, cell);
}

/**
 * Focus is leaving something in the rows. A capture listener, so the cell is closed before a
 * control's own blur handler can change the rows.
 */
export function handleCellBlur<Row>(s: VirtualListState<Row>, e: FocusEvent): void {
  const { entered } = s;
  if (entered === null) return;
  if (e.relatedTarget !== null) {
    if (cellOf(s, e.relatedTarget as Node) !== entered) closeCell(s);
    return;
  }
  // The window lost focus, not the control: it is focused again when the user comes back.
  if (entered.contains(focusedElement(s))) return;
  closeCell(s);
  // Chromium also fires blur when a focused element is removed, or hidden with its column;
  // `handleCellMutations` and `leaveHiddenColumn` cover the engines that do not.
  const target = e.target as Element;
  queueMicrotask(() => {
    const gone = !target.isConnected || !isShown(entered);
    if (gone && s.layer.isConnected && focusIsNowhere(s)) focusGrid(s);
  });
}

/** Focus `el`, or the first element of its shadow root that takes focus. */
function focusStop(el: HTMLElement): boolean {
  el.focus();
  if ((el.getRootNode() as Document | ShadowRoot).activeElement === el) return true;
  return [...(el.shadowRoot?.querySelectorAll<HTMLElement>('*') ?? [])].some(
    (inner) => isTabStop(inner) && focusStop(inner)
  );
}

/**
 * Move focus to the first control of the active cell; false when it has none that takes focus.
 * `key` is the key that asked: while it is held, its repeats must not reach the control, which Enter
 * would activate.
 */
export function enterCell<Row>(s: VirtualListState<Row>, key: string): boolean {
  const cell = s.layer.querySelector<HTMLElement>(':scope > * > [data-active-cell]');
  if (!cell) return false;
  flushMutations(s);
  const controls = [...cell.querySelectorAll<HTMLElement>('*')].filter((el) => parked.has(el));
  if (controls.length === 0) return false;
  openCell(s, cell);
  if (!controls.some(focusStop)) {
    closeCell(s);
    return false;
  }
  const swallowRepeats = (e: KeyboardEvent): void => {
    if (e.repeat && e.key === key) {
      e.preventDefault();
      e.stopImmediatePropagation();
    } else {
      s.container.removeEventListener('keydown', swallowRepeats, true);
    }
  };
  s.container.addEventListener('keydown', swallowRepeats, true);
  return true;
}

/** Where a control in a cell is, so that its counterpart can be found in a list created anew. */
export interface CellControl {
  readonly column: number;
  /** Its place among the elements of its tag in the cell. */
  readonly index: number;
  readonly rank: number;
  readonly tag: string;
}

/** Where `control` is in the rows of `container`; null when it is in no cell of them. */
export function locateControl(container: Element, control: Element): CellControl | null {
  const row = [...container.querySelectorAll<HTMLElement>('[data-rowindex]')].find((host) =>
    host.contains(control)
  );
  if (!row) return null;
  const cell = [...row.children].find((el) => el.contains(control))!;
  const tag = control.localName;
  const index = [...cell.getElementsByTagName(tag)].indexOf(control);
  return { column: columnOf(cell), index, rank: Number(row.dataset.rowindex), tag };
}

/** Focus the control at that place, if there is one that takes focus. */
export function focusControl(
  container: HTMLElement,
  { column, index, rank, tag }: CellControl
): void {
  const row = container.querySelector(`[data-rowindex="${rank}"]`);
  if (!row) return;
  const cellIn = (of: Element) => [...of.children].find((cell) => columnOf(cell) === column);
  if (!cellIn(row)) {
    // Out of view sideways, where the list before kept it because it had focus.
    scrollCellIntoView(container, cellIn(container.querySelector('[aria-rowindex="1"]')!)!);
    container.dispatchEvent(new Event('scroll'));
  }
  const cell = cellIn(row);
  const control = cell?.getElementsByTagName(tag)[index];
  if (!cell || !control) return;
  const { style } = container;
  const { scrollPaddingInlineEnd, scrollPaddingInlineStart } = style;
  // As `reserveEdge` does once the cell has focus: Chromium scrolls before that.
  if (isPinned(cell)) style.scrollPaddingInlineStart = style.scrollPaddingInlineEnd = '';
  if (!focusStop(control as HTMLElement)) {
    Object.assign(style, { scrollPaddingInlineEnd, scrollPaddingInlineStart });
  }
}

/** Leave the entered cell: its controls go back out of the Tab order and focus to the grid. */
export function releaseCell<Row>(s: VirtualListState<Row>): void {
  const { entered } = s;
  if (entered === null) return;
  const focused = entered.contains(focusedElement(s));
  closeCell(s);
  if (focused) focusGrid(s);
}

/** Bring `cell` into view sideways, in a grid whose columns are wider than it is: beside the pinned columns,
 * and its start when it is wider than the room there. */
export function scrollCellIntoView(container: HTMLElement, cell: Element): void {
  if (container.scrollWidth <= container.clientWidth) return;
  if (isPinned(cell)) return;
  const { scrollPaddingInlineEnd, scrollPaddingInlineStart } = container.style;
  const rtl = resolveTextDirection(container) === 'rtl';
  const sides = [scrollPaddingInlineStart, scrollPaddingInlineEnd].map(
    (px) => Number.parseFloat(px) || 0
  );
  const [coveredLeft, coveredRight] = (rtl ? sides.reverse() : sides) as [number, number];
  const { left, right } = cell.getBoundingClientRect();
  const edge = container.getBoundingClientRect().left + container.clientLeft;
  const beforeLeft = left - edge - coveredLeft;
  const pastRight = right - edge - container.clientWidth + coveredRight;
  if (rtl) {
    if (pastRight > 0) container.scrollLeft += pastRight;
    else if (beforeLeft < 0) container.scrollLeft += Math.max(beforeLeft, pastRight);
  } else if (beforeLeft < 0) container.scrollLeft += beforeLeft;
  else if (pastRight > 0) container.scrollLeft += Math.min(pastRight, beforeLeft);
}

/** Bring the column of the active cell into view, by its header, which is rendered wherever it is. */
export function scrollActiveCellIntoView<Row>(s: VirtualListState<Row>): void {
  const active = s.activeColumn.peek();
  const cell = s.header.children[s.columns.findIndex(({ key }) => key === active)];
  if (cell) scrollCellIntoView(s.container, cell);
}
