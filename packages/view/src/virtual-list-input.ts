// Keyboard and pointer input for `createVirtualList`. `virtual-list.ts` attaches these handlers to
// the container and removes them on dispose.
import { LATENCY_BUDGET_EXCEEDED } from './diagnostic-registry.js';
import { emitDiagnostic } from './diagnostics.js';
import { type BudgetOptions, type BudgetReport, measureBudget } from './latency-budget.js';
import { resolveTextDirection } from './text-direction.js';
import { enterCell, releaseCell } from './virtual-list-cells.js';
import {
  beginEdit,
  leaveHiddenColumn,
  moveActiveColumn,
  moveToEndColumn,
  setActiveColumn,
} from './virtual-list-editing.js';
import { isSelectionEmpty } from './virtual-list-identity.js';
import { keymapAction, pressPreview } from './virtual-list-keymap.js';
import { clamp } from './virtual-list-layout.js';
import { followViewport, scrollTo } from './virtual-list-rows.js';
import {
  clearSelection,
  extendSelection,
  moveFocus,
  selectAll,
  selectIndex,
  selectRange,
  toggleSelection,
  toggleSelectionFromPointer,
} from './virtual-list-selection.js';
import { columnOf } from './virtual-list-shown.js';
import {
  announce,
  coveredHeight,
  isRendered,
  rowAt,
  scrollIntoView,
  viewportHeight,
  type VirtualListState,
} from './virtual-list-state.js';

/** The lists whose key-press overrun has been reported (see {@link reportKeypressOverrun}). */
const overrunReported = new WeakSet<object>();

/**
 * Report the first over-budget key press of list `s` as SB601. The measured window includes the
 * adopter's `onRowActivate`, `onCursorChange`, `onSelectionChange` and `onPreview`, so the library's own gate
 * reports and never throws, whatever `setBudgetMode` says: strict mode is for the gates an
 * application measures itself. Once per list, so a slow callback does not print on every key.
 */
function reportKeypressOverrun(s: object, report: BudgetReport): void {
  if (report.withinBudget || overrunReported.has(s)) return;
  overrunReported.add(s);
  emitDiagnostic({
    code: LATENCY_BUDGET_EXCEEDED.code,
    message:
      `createVirtualList: handling a grid key press took ${report.durationMs.toFixed(1)}ms, over ` +
      `the ${report.budgetMs}ms "${report.name}" budget. The time includes onRowActivate, onCursorChange, ` +
      'onSelectionChange and onPreview, and stops before paint. ' +
      'This gate belongs to the library: it reports the first ' +
      "overrun of each list and never throws; setBudgetMode('strict') makes only your own " +
      'measureBudget gates ' +
      'throw. Fix: keep those callbacks short, and move slow work out of them. ' +
      `See: ${LATENCY_BUDGET_EXCEEDED.url}.`,
    severity: 'warn',
  });
}

/**
 * {@link reportKeypressOverrun} where development checks run, else undefined. Only the bare
 * `process.env.NODE_ENV` read folds in a production bundle, so the report and its message are
 * dropped there. With no `process` at all (an unbundled import map) the page takes the development
 * posture, as the budget mode does, and reports.
 */
let keypressReport: typeof reportKeypressOverrun | undefined;
try {
  if (process.env.NODE_ENV !== 'production') keypressReport = reportKeypressOverrun;
} catch (error) {
  if (typeof process !== 'undefined' || (error as Error | null)?.name !== 'ReferenceError') {
    throw error;
  }
  keypressReport = reportKeypressOverrun;
}

/** What a press belongs to instead of its row: the controls a cell may render (`VirtualListColumn.cell` returns
 * any lit-html result) and the grid's own inline `<select>` editor. `[tabindex]` covers custom
 * controls, including those the grid took out of the Tab order. */
const ROW_CONTROL =
  'a[href], area[href], button, input, textarea, select, label, summary, audio[controls], ' +
  'video[controls], [contenteditable]:not([contenteditable="false"]), [tabindex], ' +
  '[role="button"], [role="link"], [role="checkbox"], [role="radio"], [role="switch"], ' +
  '[role="slider"], [role="spinbutton"], [role="textbox"], [role="searchbox"], ' +
  '[role="combobox"], [role="option"], [role="tab"], [role="menuitem"], ' +
  '[role="menuitemcheckbox"], [role="menuitemradio"]';

/**
 * True when a pointer press lands on a control inside a row host. The container-level handler would
 * otherwise treat it as a grid gesture: a click on a button would also open the row's detail. Walks
 * the composed path, so a control in a cell component's open shadow root counts too.
 */
function pressesRowControl(e: Event): boolean {
  let control = false;
  for (const node of e.composedPath()) {
    const el = node as Element;
    if (el.nodeType !== Node.ELEMENT_NODE) continue;
    if (el.hasAttribute('data-rowindex')) return control;
    control ||= el.matches(ROW_CONTROL);
  }
  return false;
}

/**
 * True when a key comes from an element inside a row host. A keydown targets the focused element,
 * and the grid keeps focus on its own container, so a target inside a row is a control in a cell: a
 * native field, button or link, an element with a `role` or `tabindex` (such as the `sb-toggle`,
 * `sb-radio` or `sb-select-trigger` hosts), or a custom element whose shadow root holds the focus.
 * Its keys (Space, Enter, arrows, Ctrl+A) belong to it: otherwise Space on a toggle in a cell would
 * also toggle the row's selection.
 */
function fromRowControl(e: KeyboardEvent): boolean {
  const target = e.target as Element | null;
  if (target === null || target.nodeType !== Node.ELEMENT_NODE) return false;
  const host = target.closest('[data-rowindex]');
  return host !== null && host !== target;
}

/** Whether Escape will close an open popover, which the browser does after the key handlers ran. */
function escapeClosesPopover<Row>(s: VirtualListState<Row>): boolean {
  const root = s.container.getRootNode() as Document | ShadowRoot;
  return [...root.querySelectorAll(':popover-open')].some(
    (popover) => popover.getAttribute('popover') !== 'manual' && !popover.contains(s.container)
  );
}

/**
 * A key from a control in a cell. All but two are the control's own: Escape and F2, unless it took
 * them, give focus back to the grid with that cell active. The cursor then moves there (it is
 * elsewhere when a click focused the control) without changing the selection.
 */
function handleCellKey<Row>(s: VirtualListState<Row>, e: KeyboardEvent): void {
  const cell = s.entered;
  const host = cell?.parentElement;
  if (!cell || !host || (e.key !== 'Escape' && e.key !== 'F2')) return;
  if (e.altKey || e.ctrlKey || e.metaKey || e.shiftKey) return;
  if (e.isComposing || e.keyCode === 229) return;
  if (e.key === 'Escape' && escapeClosesPopover(s)) return;
  e.preventDefault();
  const rank = Number(host.dataset.rowindex);
  const column = s.columns[columnOf(cell)];
  if (rank !== s.selected.peek()) moveFocus(s, rank);
  if (column) setActiveColumn(s, column.key);
  releaseCell(s);
}

/**
 * The keys of the Ctrl/Cmd chords the grid maps: Ctrl/Cmd+A, Ctrl/Cmd+Space, Ctrl/Cmd+Arrow Up/Down
 * and Ctrl/Cmd+Home/End. Every other chord (Ctrl+PageUp/PageDown, Cmd+Arrow Left/Right,
 * Ctrl/Cmd+Enter, and any with Shift) is left to the browser and the operating system.
 */
const GRID_CHORD_KEYS: Readonly<Record<string, true>> = {
  ' ': true,
  a: true,
  A: true,
  ArrowUp: true,
  ArrowDown: true,
  Home: true,
  End: true,
};

/**
 * Focus entering the grid names the cursor row (or its active cell) and announces it, so a screen
 * reader hears where it is before the first arrow key.
 */
export function handleFocus<Row>(s: VirtualListState<Row>, e: FocusEvent): void {
  if (e.target !== s.container || s.count === 0) return;
  announce(s, s.selected.peek());
}

export function handleKeydown<Row>(s: VirtualListState<Row>, e: KeyboardEvent): void {
  // A handler before this one (a cell control, or the application) already took the key.
  if (e.defaultPrevented) return;
  // The resize observer (virtual-list.ts) does this as soon as a header cell is hidden; this covers a
  // column hidden in the rows alone, or with `visibility`, which changes no size.
  leaveHiddenColumn(s);
  if (fromRowControl(e)) {
    handleCellKey(s, e);
    return;
  }
  // A keymap can bind letters, so it takes no key from any other element in the container (a search
  // field beside the rows), nor one an input method is composing with (keyCode 229 in Safari).
  if (s.options.keymap && (e.target !== s.container || e.isComposing || e.keyCode === 229)) return;
  // Keys on a header control (the sort button, or anything a consumer puts in `VirtualListColumn.header`)
  // stay with it; they are not row gestures.
  if ((e.target as Element | null)?.closest?.('[role="columnheader"]')) return;
  // While a cell editor is open it owns all keys (commit/cancel live on the <select>); the grid
  // stays inert so arrows/Space don't rove or select underneath the editor.
  if (s.editing.peek() !== null) return;
  // Alt chords and the Ctrl/Cmd chords the grid does not map are browser and system shortcuts.
  if (e.altKey) return;
  if ((e.ctrlKey || e.metaKey) && (e.shiftKey || GRID_CHORD_KEYS[e.key] !== true)) return;
  // Budget: 16 ms of handler time. It covers the selection move, the re-render that runs inline and
  // the adopter's callbacks, and stops before paint (`observeInputLatency` times input to paint).
  // Always lenient: the time includes the adopter's callbacks, and a library gate must not throw
  // out of a keydown listener.
  const report = keypressReport;
  const budget: BudgetOptions =
    report === undefined ? { mode: 'lenient' } : { mode: 'lenient', onReport: (r) => report(s, r) };
  measureBudget('grid-key-handler', 16, () => runGridKey(s, e), budget);
}

/**
 * Runs the opt-in keymap for a key the grid owns. Returns true when the built-in key map must not
 * see the key: the keymap took it, or it leaves the key to the browser (a Space it reassigned).
 */
function runKeymapKey<Row>(s: VirtualListState<Row>, e: KeyboardEvent): boolean {
  const { keymap } = s.options;
  if (!keymap) return false;
  // Repeats of the held preview key are its own whatever the modifiers: Shift may change mid-hold.
  const press = s.previewPress;
  if (e.repeat && press?.code === e.code) {
    e.preventDefault();
    press.held = true;
    return true;
  }
  const action = keymapAction(keymap, e);
  if (action === 'preview' || (action && s.selectable)) {
    e.preventDefault();
    if (e.repeat) return true;
    if (action === 'preview') pressPreview(s, e);
    else toggleSelection(s);
    return true;
  }
  return (
    e.key === ' ' && !e.ctrlKey && !e.metaKey && !e.shiftKey && keymap.toggleSelection !== undefined
  );
}

/** Whether a key the grid maps is for selecting, which a grid nothing selects in leaves to the browser. */
function isSelectionKey(e: KeyboardEvent): boolean {
  // Of the Ctrl/Cmd chords the grid maps, all but Home and End are for selecting.
  return (
    ((e.ctrlKey || e.metaKey) && e.key !== 'Home' && e.key !== 'End') ||
    e.key === ' ' ||
    e.key === 'Escape' ||
    (e.shiftKey && /^(Arrow[UD]|Page|Home|End)/.test(e.key))
  );
}

/**
 * The positions with the start and with the end of the cursor row in view, which Page Down and Page Up read
 * between, or null when the row fits the grid. A header that scrolls away is read with the first row: no other
 * key gets to one that cannot be operated.
 */
function readingOf<Row>(s: VirtualListState<Row>): readonly [start: number, end: number] | null {
  const height = viewportHeight(s);
  const rank = s.selected.peek();
  const withHeader = rank === 0 && !s.headerSticks;
  const start = withHeader ? -s.headerHeight : s.layout.offsetOf(rank);
  const end = Math.max(start, s.layout.offsetOf(rank + 1) - height + coveredHeight(s));
  return height > 0 && (end > start || withHeader) ? [start, end] : null;
}

/**
 * Page Down or Page Up in a cursor row that is higher than the grid scrolls through the row before it moves on.
 * Returns whether it did, or whether there is no row to move on to. A page repeats the last lines of the one
 * before, because a line that the edge cut is whole only there.
 */
function readOn<Row>(s: VirtualListState<Row>, down: boolean): boolean {
  const offset = s.scroll.now();
  const rank = s.selected.peek();
  // The height of a row that grows is known once it is rendered.
  if (s.growth && !isRendered(s, rank)) {
    scrollIntoView(s, rank);
    followViewport(s);
  }
  const reading = readingOf(s);
  if (reading === null) return false;
  const [start, end] = reading;
  // The browser rounds a position to its own pixels.
  if (down ? offset > end - 1 : offset < start + 1) return rank === (down ? s.count - 1 : 0);
  const room = viewportHeight(s) - coveredHeight(s);
  const page = room - Math.min(room / 4, 64);
  scrollTo(s, clamp(down ? offset + page : offset - page, start, end));
  return true;
}

/** The grid's own key map, for a key {@link handleKeydown} decided the grid owns. */
function runGridKey<Row>(s: VirtualListState<Row>, e: KeyboardEvent): void {
  if (runKeymapKey(s, e) || (!s.selectable && isSelectionKey(e))) return;
  const modifier = e.ctrlKey || e.metaKey;
  // F2 begins editing the active cell, or the focused row's first editable cell (the
  // conventional spreadsheet edit key). In a cell with no editor it enters the cell's controls. The
  // repeats of a held F2 that just left a cell do not go back in.
  if (e.key === 'F2') {
    e.preventDefault();
    if (e.repeat) return;
    beginEdit(s);
    if (s.editing.peek() === null) enterCell(s, e.key);
    return;
  }
  // Enter goes into the active cell: to its first control, else its editor. On any other cell, and on
  // the row itself, it activates (opens the row). Space toggles the focused row's selection: opening
  // a row and (de)selecting it are distinct gestures.
  if (e.key === 'Enter') {
    e.preventDefault();
    if (enterCell(s, e.key)) return;
    const active = s.activeColumn.peek();
    if (s.columns.some((c) => c.key === active && c.edit)) {
      beginEdit(s);
      return;
    }
    const rank = s.selected.peek();
    if (rank < s.count) s.options.onRowActivate?.(rank, rowAt(s, rank));
    return;
  }
  if (e.key === ' ') {
    e.preventDefault();
    // Shift+Space selects the band from the anchor to the cursor (after Ctrl+Arrow moved the
    // cursor away from it); Space and Ctrl/Cmd+Space toggle the cursor row.
    if (e.shiftKey && !modifier) selectRange(s, s.selected.peek());
    else toggleSelection(s);
    return;
  }
  // Left/Right move the active cell over the focused row's shown columns, which a right-to-left page
  // mirrors.
  if (e.key === 'ArrowLeft' || e.key === 'ArrowRight') {
    e.preventDefault();
    const forward = resolveTextDirection(s.container) === 'rtl' ? 'ArrowLeft' : 'ArrowRight';
    moveActiveColumn(s, e.key === forward ? 1 : -1);
    return;
  }
  if (modifier && (e.key === 'a' || e.key === 'A')) {
    e.preventDefault();
    selectAll(s);
    return;
  }
  if (e.key === 'Escape') {
    // The repeats of a held Escape that just left a cell do not clear the selection.
    if (e.repeat || isSelectionEmpty(s.selection.peek())) return;
    e.preventDefault();
    clearSelection(s);
    return;
  }
  // Home/End move to the row's first or last shown cell while a cell is active, and to the first or last
  // row otherwise. Ctrl/Cmd+Home/End always go to that row (and, with a cell active, to its first or
  // last cell) and, like Ctrl/Cmd+Arrow, leave the selection alone. Shift extends it, below.
  if ((e.key === 'Home' || e.key === 'End') && !e.shiftKey) {
    const onCell = s.activeColumn.peek() !== null;
    if (modifier || onCell) {
      e.preventDefault();
      if (modifier) moveFocus(s, e.key === 'Home' ? 0 : s.count - 1);
      if (onCell) moveToEndColumn(s, e.key === 'Home' ? 1 : -1);
      return;
    }
  }
  let page = 0;
  if (e.key === 'PageDown' || e.key === 'PageUp') {
    if (!e.shiftKey && readOn(s, e.key === 'PageDown')) {
      e.preventDefault();
      return;
    }
    page =
      s.growth?.page(e.key === 'PageDown') ??
      Math.max(1, Math.floor((viewportHeight(s) - coveredHeight(s)) / s.layout.heightOf(0)));
  }
  const moves: Record<string, number> = {
    ArrowDown: 1,
    ArrowUp: -1,
    PageDown: page,
    PageUp: -page,
    Home: -s.count,
    End: s.count,
  };
  const delta = moves[e.key];
  if (delta === undefined) return;
  e.preventDefault();
  // Ctrl/Cmd+Arrow moves the cursor and leaves the selection alone, so Space can then add a row
  // that is not next to the others.
  if (modifier && !e.shiftKey && (e.key === 'ArrowDown' || e.key === 'ArrowUp')) {
    moveFocus(s, s.selected.peek() + delta);
    return;
  }
  // Shift with any move key (arrows, Page Up/Down, Home/End) range-extends the selection from the
  // anchor; a bare move key collapses it.
  if (e.shiftKey) {
    extendSelection(s, delta);
    return;
  }
  selectIndex(s, s.selected.peek() + delta);
  // Upwards, a row higher than the grid is read from its end.
  const reading = e.key === 'PageUp' && readingOf(s);
  if (reading) scrollTo(s, reading[1]);
}

/** How far (CSS px) a touch or pen contact may travel and still count as a tap rather than a pan. */
const TAP_SLOP_PX = 10;

/** Pointer input for one list: the container's `pointerdown` handler and the gesture it may own,
 * and its `click` handler. */
export interface PointerInput {
  /** Drops a pending press and its gesture listeners without activating anything. */
  cancel(): void;
  readonly handleClick: (e: MouseEvent) => void;
  /** Listens in the capture phase, as {@link PointerInput.notePointerDown} does. */
  readonly handleMouseDown: () => void;
  readonly handlePointerDown: (e: PointerEvent) => void;
  /** Listens in the capture phase, so that a cell which stops the event is still seen. */
  readonly notePointerDown: () => void;
}

/** A pointer held down on a row, waiting for its `pointerup` to become a press. */
interface PendingPress<Row> {
  /** The key of the editable column a touch or pen contact started on, else null. */
  readonly columnKey: string | null;
  readonly ctrlKey: boolean;
  readonly metaKey: boolean;
  /** The list's scroll position at `pointerdown`. */
  readonly offset: number;
  readonly pointerId: number;
  /** The hit host's rank at `pointerdown`. */
  readonly rank: number;
  /** The row's data at `pointerdown`, or null while it is still to be delivered. */
  readonly row: Row | null;
  readonly shiftKey: boolean;
  /** A touch or pen contact, which may turn into a pan. */
  readonly touch: boolean;
  readonly x: number;
  readonly y: number;
}

type PressModifiers = Pick<PointerEvent, 'ctrlKey' | 'metaKey' | 'shiftKey'>;

/** The rank of the data row a `pointerdown` or `click` is for, or null when it is not on a row or
 * belongs to a control in a cell. */
function targetRank<Row>(s: VirtualListState<Row>, e: Event): number | null {
  // A press on a cell's control or the open inline editor belongs to that control.
  if (pressesRowControl(e)) return null;
  // A click must land on an actual pooled data row host to select/activate. `[data-rowindex]`
  // (not `[role="row"]`, which the header also carries) excludes the header and empty space below
  // the last row (or, on platforms with overlay-less scrollbars, the scrollbar itself), which
  // deliver pointerdown with target === the container.
  const host = (e.target as HTMLElement | null)?.closest<HTMLElement>('[data-rowindex]');
  if (!host) return null;
  // The rank is the hit host's, not one derived from the pointer's y: while a re-rank slide
  // runs, a host is drawn away from its layout slot, and the click belongs to the row under the
  // pointer, not to whichever row's slot that y is. A tap keeps this rank to its `pointerup` for
  // the same reason.
  const rank = Number(host.dataset.rowindex);
  return rank >= 0 && rank < s.count ? rank : null;
}

/** Selects (and, for a plain press, activates) `rank` as a pointer press with `mods` held. */
function pressRow<Row>(s: VirtualListState<Row>, rank: number, mods: PressModifiers): void {
  // The window may have shrunk since the rank was read (a tap reads it at down time).
  if (rank < 0 || rank >= s.count) return;
  if (!s.selectable && (mods.ctrlKey || mods.metaKey || mods.shiftKey)) return;
  // Modifier-clicks build a multi-selection without opening the row.
  if (mods.ctrlKey || mods.metaKey) {
    toggleSelectionFromPointer(s, rank);
    return;
  }
  if (mods.shiftKey) {
    selectRange(s, rank);
    return;
  }
  selectIndex(s, rank);
  // A plain tap both moves the cursor and opens the row: touch has no separate "activate" gesture.
  s.options.onRowActivate?.(s.selected.peek(), rowAt(s, s.selected.peek()));
}

/** The editable cell `target` sits in: its row's rank and its column's key, or null when the
 * target is not inside a row, or the cell is not editable. */
function editableCellAt<Row>(
  s: VirtualListState<Row>,
  target: EventTarget | null
): { readonly key: string; readonly rank: number } | null {
  let cell = target as Element | null;
  const host = cell?.closest<HTMLElement>('[data-rowindex]');
  if (!cell || !host) return null;
  while (cell && cell.parentElement !== host) cell = cell.parentElement;
  if (!cell) return null;
  const column = s.columns[columnOf(cell)];
  const rank = Number(host.dataset.rowindex);
  return column?.edit && rank >= 0 && rank < s.count ? { key: column.key, rank } : null;
}

/**
 * A double-click on an editable cell opens its editor (the mouse counterpart of F2): the click's
 * `pointerup` already moved the cursor to the row, and this makes the cell the active one and edits
 * it. A click with a modifier, or on the open editor or another control in a cell, is not this gesture.
 */
export function handleDoubleClick<Row>(s: VirtualListState<Row>, e: MouseEvent): void {
  if (e.button !== 0 || e.altKey || e.ctrlKey || e.metaKey || e.shiftKey) return;
  if (s.editing.peek() !== null || pressesRowControl(e)) return;
  const hit = editableCellAt(s, e.target);
  if (hit === null) return;
  if (hit.rank !== s.selected.peek()) selectIndex(s, hit.rank);
  setActiveColumn(s, hit.key);
  beginEdit(s, hit.key);
}

/**
 * The rank of the data row a `pointerup` was released over, or null when it was not on one. The point
 * is hit-tested because Gecko targets the release of a text-selection drag at the pressed row; a
 * synthetic event with no coordinates has only its target.
 */
function releasedRank<Row>(s: VirtualListState<Row>, e: PointerEvent): number | null {
  const root = s.container.getRootNode() as Document | ShadowRoot;
  const hit =
    e.clientX || e.clientY ? root.elementFromPoint(e.clientX, e.clientY) : e.composedPath()[0];
  let node = (hit ?? null) as Node | null;
  while (node && node.parentNode !== s.layer) node = node.parentNode;
  const rank = (node as HTMLElement | null)?.dataset.rowindex;
  return rank === undefined ? null : Number(rank);
}

/** Whether `rank` still holds what was pressed: by id with `rowId`, else by its place. Without data at
 * `rank` there is no row on the screen to act on. */
function isPressedRow<Row>(
  s: VirtualListState<Row>,
  press: PendingPress<Row>,
  rank: number
): boolean {
  const { rowId } = s.options;
  const row = rowAt(s, rank);
  if (row === null) return false;
  return rowId && press.row !== null ? rowId(row) === rowId(press.row) : rank === press.rank;
}

/**
 * A press selects and activates its row on the same pointer's `pointerup`, never on `pointerdown`,
 * so it can still be abandoned (WCAG 2.5.2). A mouse press (or one with no `pointerType`) must be
 * released over the row it went down on. A touch or pen contact must end as a tap: until its
 * `pointerup` the browser may still claim it as a pan, which ends in `pointercancel`, and a scroll is
 * not a tap. Either way the row must still be there ({@link isPressedRow}). The
 * `pointermove`/`pointerup`/`pointercancel` listeners exist only while a press is pending.
 */
export function createPointerInput<Row>(
  s: VirtualListState<Row>,
  container: HTMLElement
): PointerInput {
  const doc = container.ownerDocument;
  let pending: PendingPress<Row> | null = null;

  const cancel = (): void => {
    if (pending === null) return;
    pending = null;
    doc.removeEventListener('pointermove', onMove, true);
    doc.removeEventListener('pointerup', onUp, true);
    doc.removeEventListener('pointercancel', onCancel, true);
  };

  const onMove = (e: PointerEvent): void => {
    if (pending === null || e.pointerId !== pending.pointerId) return;
    if (!pending.touch) {
      // A move with no button held: the release went elsewhere (a context menu, a dialog).
      if (e.buttons === 0) cancel();
      return;
    }
    if (Math.hypot(e.clientX - pending.x, e.clientY - pending.y) > TAP_SLOP_PX) cancel();
  };

  const onUp = (e: PointerEvent): void => {
    if (pending === null || e.pointerId !== pending.pointerId) return;
    const press = pending;
    cancel();
    const { touch, x, y } = press;
    const moved = Math.hypot(e.clientX - x, e.clientY - y);
    // A scroll during the contact (a pan, or a tap that only stopped momentum) is not a tap. A mouse that
    // stayed where it was, over a list that did not scroll, is still on its row, whatever is drawn there: the
    // late correction of a long list moves its rows by a fraction of a pixel in Firefox, which puts a mouse
    // at the edge of a row over the next one (#1018).
    const stayed =
      s.scroll.now() === press.offset && (touch ? moved <= TAP_SLOP_PX : !moved && (x || y));
    const rank = stayed ? press.rank : touch ? null : releasedRank(s, e);
    // Live data can have moved another row there.
    if (rank === null || !isPressedRow(s, press, rank)) return;
    if (touch) tapRow(press);
    else pressRow(s, rank, press);
  };

  // A tap on an editable cell makes it the active cell; a tap on the active cell of the cursor row
  // edits it (touch has no double-click or F2). The editing tap does not select or activate the row
  // again: it is already the cursor row.
  const tapRow = (tap: PressModifiers & Pick<PendingPress<Row>, 'columnKey' | 'rank'>): void => {
    const plain = !tap.ctrlKey && !tap.metaKey && !tap.shiftKey;
    const key = plain ? tap.columnKey : null;
    if (
      key !== null &&
      s.editing.peek() === null &&
      tap.rank === s.selected.peek() &&
      s.activeColumn.peek() === key
    ) {
      beginEdit(s, key);
      return;
    }
    pressRow(s, tap.rank, tap);
    if (key !== null) setActiveColumn(s, key);
  };

  const onCancel = (e: PointerEvent): void => {
    if (pending !== null && e.pointerId === pending.pointerId) cancel();
  };

  const handlePointerDown = (e: PointerEvent): void => {
    const touch = e.pointerType !== 'mouse' && e.pointerType !== '';
    if (touch && !e.isPrimary) {
      // A second finger turns the contact into a pinch or multi-finger pan; neither is a tap.
      cancel();
      return;
    }
    // Right/middle-click and non-primary pointer buttons must not move the cursor or activate a
    // row; only the primary button (0) does.
    if (e.button !== 0) return;
    const rank = targetRank(s, e);
    if (rank === null) return;
    cancel();
    pending = {
      columnKey: touch ? (editableCellAt(s, e.target)?.key ?? null) : null,
      pointerId: e.pointerId,
      rank,
      row: rowAt(s, rank),
      touch,
      x: e.clientX,
      y: e.clientY,
      offset: s.scroll.now(),
      ctrlKey: e.ctrlKey,
      metaKey: e.metaKey,
      shiftKey: e.shiftKey,
    };
    // Capture phase on the document: a touch `pointerup` targets the pressed host only while it
    // stays connected, and a consumer's `stopPropagation` inside a cell must not strand the press.
    doc.addEventListener('pointermove', onMove, true);
    doc.addEventListener('pointerup', onUp, true);
    doc.addEventListener('pointercancel', onCancel, true);
  };

  // WebKit on macOS (Safari 27.3.1) sends no `pointerdown` for the first press after a drag of
  // selected text: only `mousedown`, `pointerup`, `mouseup` and `click` (#965).
  let pointerDownSeen = false;
  let unannounced = false;

  const notePointerDown = (): void => {
    pointerDownSeen = true;
  };

  const handleMouseDown = (): void => {
    unannounced = !pointerDownSeen;
    pointerDownSeen = false;
    // The press that started the text drag got no `pointerup` and may still be pending.
    if (unannounced) cancel();
  };

  // A `click` with no press behind it: one with `detail` 0 (`row.click()`, or assistive technology
  // that sends no pointer events), or one whose press had no `pointerdown`. It acts as a tap. Every
  // other click follows a press that `pointerup` handles, so no click acts twice. A mouse released
  // on another row clicks their common ancestor, which is no row.
  const handleClick = (e: MouseEvent): void => {
    if (e.detail && !unannounced) return;
    const rank = targetRank(s, e);
    if (rank === null) return;
    tapRow({
      // A mouse click selects and opens, and edits nothing.
      columnKey: e.detail ? null : (editableCellAt(s, e.target)?.key ?? null),
      rank,
      ctrlKey: e.ctrlKey,
      metaKey: e.metaKey,
      shiftKey: e.shiftKey,
    });
  };

  return { handleClick, handleMouseDown, handlePointerDown, notePointerDown, cancel };
}
