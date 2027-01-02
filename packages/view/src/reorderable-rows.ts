// The `@statebloom/view/reorderable-rows` entry point: lists and tables whose rows the user moves, with
// `reorderColumn`. Few grids need it, so it is not in the entry of the list, and an application that wants it calls
// `enableReorderableRows()`. Design reasoning: packages/view/DESIGN.md, `reorderable-rows.ts`.
//
//   - A column of handles. A handle is dragged (reorder-pointer.ts) or opens a menu (reorder-menu.ts), and Alt with
//     the up or down arrow moves the cursor row. Each is one call of `onItemMove`. The list changes no order.
//   - The column is the first where the main pointer is fine, and the last where it is coarse: beside the thumb.
//     The order in the document is the one on the screen, and both follow when the pointer changes.
//   - Focus stays on the grid, and the cursor follows its row by id, as after any other delta.
//   - Moves that the application has not shown yet are held in `reorder-window.ts`. With none held there is no
//     order, and a press looks at the rows around it alone, whatever the length of the list.
//   - The row in the user's hand can be far from the rows in view. So its host leaves the pool, where a rank owns a
//     host, and another one takes its slot (`VirtualListState.lifted`). It goes back when everything is at rest.
//   - A row whose move could not be stored is tinted once the list shows it at its old place (#1198). A move that was
//     refused is not.
//   - A handle is no Tab stop and takes no focus from a press. Enter on its cell opens the menu at once.
import { setOpenerState } from './overlays/menu-tree.js';
import { render } from './render.js';
import type { MoveDirection } from './reorder.js';
import {
  coarsePointer,
  handleClasses,
  handleStyle,
  KEY_REST_MS,
  moveShortcuts,
  movesToward,
  ReorderMenu,
  reorderListText,
} from './reorder-menu.js';
import { ReorderPointer, type PlacedRow, type ReorderSurface } from './reorder-pointer.js';
import {
  dropEarlier,
  isMoved,
  moveBeside,
  moveToward,
  placesOf,
  rankOf,
  showRows,
  windowAround,
  type ItemMoveDetail,
  type RankedRows,
  type WindowMove,
  type WindowOrder,
} from './reorder-window.js';
import { signal, unowned, untrack } from './signals.js';
import { styleProperties, type StyleProperties } from './style-properties.js';
import { releaseCell } from './virtual-list-cells.js';
import {
  countPinnable,
  everyColumn,
  followColumns,
  measureColumns,
  mountPinnedHeaders,
} from './virtual-list-columns.js';
import { leaveEditor } from './virtual-list-editing.js';
import { findRanks, holdsWholeResult, windowIdentity } from './virtual-list-identity.js';
import { provideRowReorder, type RowReorder } from './virtual-list-reorder.js';
import { finishReorderAnimations, followViewport, makeEntry } from './virtual-list-rows.js';
import { hasHandleLast, layoutGridRow, REORDER_COLUMN_KEY } from './virtual-list-scaffold.js';
import { fillCell } from './virtual-list-selection-column.js';
import { moveFocus } from './virtual-list-selection.js';
import {
  coveredHeight,
  entryAt,
  rowAt,
  scrollIntoView,
  syncCursorReference,
  type PoolEntry,
  type VirtualListState,
} from './virtual-list-state.js';
import type { VirtualListColumn } from './virtual-list-types.js';
import { html } from 'lit-html';

/** How long the live region stays empty before a text, so that the same text is spoken again. */
const SPEAK_MS = 50;

const handleClass = `${handleClasses.join(' ')} sb:data-[disabled]:cursor-not-allowed sb:data-[disabled]:opacity-50`;
/** The handle fills its cell, so that a finger finds it. */
const HANDLE_STYLE: StyleProperties = {
  ...Object.fromEntries(handleStyle),
  height: '100%',
  width: '100%',
};

/** The column of the handles. {@link RowReorder.updateRow} names them. */
const REORDER_COLUMN: VirtualListColumn<unknown> = {
  cell: () =>
    html`<button
      type="button"
      tabindex="-1"
      class=${handleClass}
      aria-haspopup="menu"
      ${styleProperties(HANDLE_STYLE)}
    ></button>`,
  key: REORDER_COLUMN_KEY,
};

function withHandles<Row>(
  columns: ReadonlyArray<VirtualListColumn<Row>>,
  isLast = coarsePointer().matches
): ReadonlyArray<VirtualListColumn<Row>> {
  const others = columns.filter(({ key }) => key !== REORDER_COLUMN_KEY);
  return isLast ? [...others, REORDER_COLUMN] : [REORDER_COLUMN, ...others];
}

const cellIn = (row: Element): HTMLElement | undefined =>
  row.getElementsByClassName(REORDER_COLUMN_KEY)[0] as HTMLElement | undefined;

const handleOf = (row: Element | undefined): HTMLElement | null =>
  (row && cellIn(row)?.querySelector('button')) ?? null;

/** Put the column of handles at the other side of a list that shows rows. */
function changeSide<Row>(s: VirtualListState<Row>, isLast: boolean): void {
  releaseCell(s);
  leaveEditor(s);
  const active = s.activeColumn.peek();
  s.activeColumn.set(null);
  s.columns = withHandles(s.columns, isLast);
  s.pinnable = countPinnable(s.columns);
  const { header } = s;
  const cell = cellIn(header)!;
  cell.removeAttribute('style');
  if (isLast) header.append(cell);
  else header.prepend(cell);
  fillCell(cell);
  for (const [index, { ariaColIndex }] of [...header.children].entries()) {
    if (ariaColIndex !== String(index + 1)) {
      header.children[index]!.setAttribute('aria-colindex', String(index + 1));
    }
  }
  for (const { host } of [...s.pool, { host: header }]) {
    const { display } = host.style;
    layoutGridRow(host, s.columns);
    host.style.display = display;
  }
  mountPinnedHeaders(s);
  s.columnEdges = undefined;
  s.columnView.set(everyColumn(s.columns.length));
  measureColumns(s);
  followColumns(s);
  s.activeColumn.set(active);
  syncCursorReference(s);
}

/** Take the host of `entry` out of the pool, for the row in the user's hand. */
function takeOut<Row>(
  s: VirtualListState<Row>,
  entry: PoolEntry<Row>,
  spare: PoolEntry<Row> | undefined
): void {
  finishReorderAnimations(s);
  s.pool[s.pool.indexOf(entry)] = spare ?? unowned(() => makeEntry(s));
  s.lifted = entry;
}

/** Give the host of the lifted row back to the pool. Returns the entry that has no slot now. */
function putBack<Row>(s: VirtualListState<Row>): PoolEntry<Row> | undefined {
  const entry = s.lifted;
  if (entry === null) return undefined;
  s.lifted = null;
  const rank = entry.pos.peek();
  const { end, start } = s.bound ?? { end: 0, start: 0 };
  if (rank < start || rank >= end) {
    entry.pos.set(-1);
    entry.data.set(null);
    return entry;
  }
  const slot = rank % s.pool.length;
  const other = s.pool[slot];
  s.pool[slot] = entry;
  // Rows have come and gone around it since it was taken out.
  const before = rank > start ? entryAt(s, rank - 1)?.host : undefined;
  const { host } = entry;
  if (before === undefined) {
    if (s.layer.firstElementChild !== host) s.layer.prepend(host);
  } else if (host.previousElementSibling !== before) before.after(host);
  return other;
}

function mountRowReorder<Row>(
  s: VirtualListState<Row>,
  rowId: (row: Row) => string
): RowReorder<Row> {
  const { container, layer } = s;
  const doc = container.ownerDocument;
  const allowed = signal(true);
  const text = () => untrack(() => reorderListText.read());
  /** The moves that are not shown yet, or undefined without any. */
  let order: WindowOrder | undefined;
  /** The last move of each row, while the application stores it. */
  const last = new Map<string, ItemMoveDetail>();
  /** The moves that could not be stored and that the list still shows. */
  const failed = new Map<string, ItemMoveDetail>();
  /** The cursor row to keep in view until its move is shown. */
  let followed: string | null = null;
  /** Whether that move has been shown, so that it is time to scroll. */
  let isShown = false;
  let spoken: ReturnType<typeof setTimeout> | undefined;
  let spare: PoolEntry<Row> | undefined;
  /** The handle whose menu is open. Another row can get its host. */
  let opener: HTMLElement | null = null;

  const rows: RankedRows = {
    get count() {
      return s.count;
    },
    idAt(rank) {
      const row = rowAt(s, rank);
      return row === null ? undefined : rowId(row);
    },
  };

  /** The entries that show a row, from the top down. */
  const shownEntries = (): PoolEntry<Row>[] =>
    (s.lifted ? [...s.pool, s.lifted] : s.pool)
      .filter(({ data }) => data.peek() !== null)
      .sort((a, b) => a.pos.peek() - b.pos.peek());
  const entryOf = (id: string): PoolEntry<Row> | undefined =>
    shownEntries().find(({ data }) => rowId(data.peek()!) === id);

  /** The row `target` is the handle of. */
  const entryOfHandle = (target: EventTarget | null): PoolEntry<Row> | undefined => {
    const handle = (target as Element).closest('button');
    return handle === null
      ? undefined
      : shownEntries().find(({ host }) => handleOf(host) === handle);
  };

  const ranksOf = (ids: readonly string[]): ReadonlyMap<string, number> =>
    findRanks(windowIdentity(s.rows, s.windowStart, s.count, rowId), ids);

  /** The order to move `id` in, which the page shows at `rank`. */
  const orderFor = (id: string, rank: number, beside?: number): WindowOrder =>
    order && rankOf(order, id) >= 0 ? order : windowAround(rows, rank, beside);

  const nameOf = (id: string, rank: number): string => {
    const row = entryOf(id)?.data.peek() ?? rowAt(s, rank);
    return (row && s.options.rowLabel?.(row)) || String(rank + 1);
  };

  const speak = (message: string, delay = SPEAK_MS): void => {
    clearTimeout(spoken);
    s.live.textContent = '';
    spoken = setTimeout(() => (s.live.textContent = message), delay);
  };

  /** Say where `id` is. While a key is held, only the last place counts. */
  const speakOf = (
    id: string,
    message: 'moved' | 'notMoved' | 'position',
    isHeld = false
  ): void => {
    const rank = order ? rankOf(order, id) : (ranksOf([id]).get(id) ?? -1);
    if (rank < 0) return;
    speak(text()[message](nameOf(id, rank), rank + 1, s.count), isHeld ? KEY_REST_MS : SPEAK_MS);
  };

  const hold = (next: WindowOrder | undefined): void => {
    order = next && next.state.held.size > 0 ? next : undefined;
  };

  /** Mark the rows whose move could not be stored, once the application has taken it back. The list slides them there,
   * as after any change of the order. */
  const markFailed = (): void => {
    if (failed.size === 0) return;
    const ranks = ranksOf([...failed.keys()]);
    for (const [id, move] of failed) {
      const rank = ranks.get(id);
      if (rank !== undefined && isMoved(rows, rank, move)) continue;
      failed.delete(id);
      const host = entryOf(id)?.host;
      if (host !== undefined) pointer.tint(host);
    }
  };

  /** The application could not store `move`, and says so later than at once. Answers can come in any order, and only the last move
   * of a row counts. */
  const undo = (move: ItemMoveDetail): void => {
    const { id } = move;
    if (last.get(id) !== move) {
      if (order) order = dropEarlier(order, id);
      return;
    }
    last.delete(id);
    // Other moves that are held were counted from this one.
    order = undefined;
    pointer.putBack();
    if (followed === id) followed = null;
    speakOf(id, 'notMoved');
    failed.set(id, move);
    markFailed();
  };

  /** Hand `move` to the application. Whether it took it, refused it, or failed to store it at once. */
  const report = (move: ItemMoveDetail): 'failed' | 'refused' | 'taken' => {
    let outcome: Promise<void> | boolean | void;
    try {
      outcome = s.options.onItemMove?.(move);
    } catch {
      return 'failed';
    }
    const { id } = move;
    if (typeof outcome !== 'object') {
      last.delete(id);
      return outcome === false ? 'refused' : 'taken';
    }
    last.set(id, move);
    // That it was stored ends nothing else: the move is held until the list shows it.
    outcome.then(
      () => last.get(id) === move && last.delete(id),
      () => undo(move)
    );
    return 'taken';
  };

  const take = (
    { move, order: next }: NonNullable<WindowMove>,
    { follows, isHeld }: { readonly follows: boolean; readonly isHeld: boolean }
  ): boolean => {
    const before = order;
    const { id } = move;
    // First, so that an application that shows the move at once finds it.
    hold(next);
    followed = follows ? id : null;
    isShown = false;
    failed.delete(id);
    const answer = report(move);
    const isTaken = answer === 'taken';
    if (!isTaken) {
      order = before;
      followed = null;
    }
    speakOf(id, isTaken ? 'moved' : 'notMoved', isHeld && isTaken);
    if (answer === 'failed') {
      failed.set(id, move);
      markFailed();
    }
    return isTaken;
  };

  const moveRow = (id: string, direction: MoveDirection, isHeld = false): void => {
    const rank = ranksOf([id]).get(id);
    if (rank === undefined) return;
    const from = orderFor(id, rank);
    const moved = moveToward(from, id, direction);
    if (moved !== undefined) take(moved, { follows: true, isHeld });
    else if (!isHeld) {
      const at = rankOf(from, id);
      const isUp = direction === 'up' || direction === 'top';
      if (at === (isUp ? 0 : s.count - 1)) speakOf(id, 'position');
    }
  };

  const menuHolder = doc.createElement('div');
  // Beside the grid, which may own nothing but rows.
  if (container.parentNode) container.after(menuHolder);
  else container.append(menuHolder);
  const menu = new ReorderMenu({
    changed: () => render(menu.template(), menuHolder),
    element: menuHolder,
    focusBack: () => container.focus({ preventScroll: true }),
    handle: (id) => handleOf(entryOf(id)?.host),
    move: moveRow,
    placement: () => (hasHandleLast(s.columns) ? 'bottom-end' : 'bottom-start'),
    position(id) {
      const rank = entryOf(id)?.pos.peek() ?? -1;
      return [rank < 0 ? rank : rankOf(orderFor(id, rank), id), s.count];
    },
    scope: container.parentElement ?? container,
    text,
  });

  const openMenu = (entry: PoolEntry<Row>): void => {
    const row = entry.data.peek();
    if (row === null) return;
    const id = rowId(row);
    menu.open(id, false);
    opener = handleOf(entry.host);
  };

  const placeOf = (id: string, rank: number, node?: HTMLElement): PlacedRow => {
    const top = s.layout.offsetOf(rank);
    return { bottom: top + s.layout.heightOf(rank), id, node, top };
  };
  const surface: ReorderSurface = {
    coveredBy: (scroller) => (scroller === container ? coveredHeight(s) : 0),
    element: layer,
    isComputed: true,
    origin: () => layer.getBoundingClientRect().top - s.scroll.shift,
    rows(target) {
      const places = shownEntries().map(({ data, host, pos }) =>
        placeOf(rowId(data.peek()!), pos.peek(), host)
      );
      if (target === undefined || places.some(({ id }) => id === target)) return places;
      const rank = ranksOf([target]).get(target);
      if (rank === undefined) return places;
      return [...places, placeOf(target, rank)].sort((a, b) => a.top - b.top);
    },
  };
  const pointer = new ReorderPointer(container, {
    // The list takes in its rows when they come.
    catchUp: () => {},
    dropped(id, beside, isAfter) {
      const from = entryOf(id)?.pos.peek();
      const to = entryOf(beside)?.pos.peek();
      if (from === undefined || to === undefined) return false;
      const moved = moveBeside(orderFor(id, from, to), id, beside, isAfter);
      // An earlier move that is not shown yet takes it there.
      if (moved === undefined) return order?.state.held.has(id) === true;
      return take(moved, { follows: false, isHeld: false });
    },
    settled() {
      spare = putBack(s) ?? spare;
      syncCursorReference(s);
    },
    surface: () => surface,
    toggled(isDragging) {
      container.classList.toggle('sb:cursor-grabbing', isDragging);
      if (!isDragging) return;
      menu.close(true);
      releaseCell(s);
      leaveEditor(s);
      const entry = entryOf(dragged);
      if (entry === undefined) return;
      takeOut(s, entry, spare);
      spare = undefined;
    },
  });
  /** The row whose handle was pressed last. */
  let dragged = '';

  // ── Input ────────────────────────────────────────────────────────────────────

  const isNamingRow = (): boolean =>
    container.getAttribute('aria-activedescendant')?.startsWith(s.rowIdPrefix) ?? true;

  // A capture listener: it runs before the list's own, which takes Enter on a cell for the row.
  const onKeydown = (event: KeyboardEvent): void => {
    if (event.defaultPrevented || pointer.isDragging || s.count === 0) return;
    if (event.target !== container || s.editing.peek() !== null || !isNamingRow()) return;
    const rank = s.selected.peek();
    const direction = movesToward(event);
    const isOnHandle = s.activeColumn.peek() === REORDER_COLUMN_KEY;
    const { altKey, ctrlKey, key, metaKey, shiftKey } = event;
    const opens =
      isOnHandle &&
      (key === 'Enter' || key === 'F2') &&
      !(altKey || ctrlKey || metaKey || shiftKey);
    if (direction === undefined && !opens) return;
    event.preventDefault();
    if (!allowed.peek()) {
      if (!event.repeat) speak(text().sorted);
      return;
    }
    if (direction !== undefined) {
      const row = rowAt(s, rank);
      if (row !== null) moveRow(rowId(row), direction, event.repeat);
      return;
    }
    // The press that chose a move is still held when the focus comes back here.
    if (event.repeat) return;
    scrollIntoView(s, rank);
    followViewport(s);
    const entry = entryAt(s, rank);
    if (entry !== undefined) openMenu(entry);
  };

  /** The first pointer, with its main button. On a Mac, a click with Control is one of the second button. */
  const onPointerDown = (event: PointerEvent): void => {
    if (event.button !== 0 || !event.isPrimary || event.ctrlKey || !allowed.peek()) return;
    const row = entryOfHandle(event.target)?.data.peek();
    if (row == null) return;
    dragged = rowId(row);
    pointer.press(event, dragged);
  };

  // The focus stays on the grid.
  const onMouseDown = (event: MouseEvent): void => {
    if (entryOfHandle(event.target)) event.preventDefault();
  };

  const onClick = (event: MouseEvent): void => {
    const entry = entryOfHandle(event.target);
    if (entry === undefined) return;
    if (!allowed.peek()) {
      speak(text().sorted);
      return;
    }
    if (menu.opened !== null && handleOf(entry.host) === opener) {
      menu.close(true);
      return;
    }
    moveFocus(s, entry.pos.peek());
    openMenu(entry);
  };

  const coarse = coarsePointer();
  const onPointerKind = (): void => {
    pointer.stop();
    menu.close(true);
    changeSide(s, coarse.matches);
  };

  container.addEventListener('keydown', onKeydown, true);
  // The layer is the list's own and goes with it, so these need no removal.
  layer.addEventListener('pointerdown', onPointerDown);
  layer.addEventListener('mousedown', onMouseDown);
  layer.addEventListener('click', onClick);
  coarse.addEventListener('change', onPointerKind);

  const priorShortcuts = container.getAttribute('aria-keyshortcuts');
  const setShortcuts = (value: string | null): void => {
    if (value === null) container.removeAttribute('aria-keyshortcuts');
    else container.setAttribute('aria-keyshortcuts', value);
  };
  setShortcuts(moveShortcuts());
  fillCell(cellIn(s.header)!);

  return {
    allow(next) {
      if (next === allowed.peek()) return;
      allowed.set(next);
      setShortcuts(next ? moveShortcuts() : priorShortcuts);
      if (next) return;
      pointer.stop();
      menu.close(true);
      order = undefined;
      followed = null;
    },
    dispose() {
      pointer.stop();
      menu.dispose();
      menuHolder.remove();
      clearTimeout(spoken);
      container.removeEventListener('keydown', onKeydown, true);
      coarse.removeEventListener('change', onPointerKind);
      setShortcuts(priorShortcuts);
    },
    follow() {
      const { lifted } = s;
      const row = lifted?.data.peek();
      const liftedId = row == null ? undefined : rowId(row);
      if (order === undefined && liftedId === undefined) return;
      const places = order ? placesOf(order) : [];
      const ranks = ranksOf(liftedId === undefined ? places : [...places, liftedId]);
      if (order) {
        const id = followed;
        // The application has shown a move to where no row is loaded. The cursor goes there too.
        const at = s.selected.peek();
        const other = rows.idAt(at);
        if (id !== null && !ranks.has(id) && other !== undefined && other !== id) {
          const whole = holdsWholeResult(windowIdentity(s.rows, s.windowStart, s.count, rowId));
          const to = rankOf(order, id);
          if (!whole && to >= 0) s.selected.set(Math.min(to, s.count - 1));
        }
        hold(showRows(order, rows, [...ranks.values()]));
      }
      if (followed !== null && !order?.state.held.has(followed)) isShown = true;
      if (!lifted || liftedId === undefined) return;
      const rank = ranks.get(liftedId) ?? lifted.pos.peek();
      const now = rows.idAt(rank);
      if (rank < s.count && (now === undefined || now === liftedId)) {
        lifted.pos.set(rank);
        if (now !== undefined) lifted.data.set(rowAt(s, rank));
      } else {
        // The row is gone, and the drag ends with it.
        lifted.pos.set(-1);
        lifted.data.set(null);
      }
    },
    followed() {
      markFailed();
      if (followed === null || !isShown) return;
      followed = null;
      scrollIntoView(s, s.selected.peek());
      followViewport(s);
    },
    rendered() {
      const { opened } = menu;
      if (opened !== null && handleOf(entryOf(opened)?.host) !== opener) menu.close(true);
      pointer.refresh(order?.state.held ?? new Map());
    },
    updateRow(host, row, rank) {
      const cell = cellIn(host);
      const handle = handleOf(host);
      if (cell === undefined || handle === null) return;
      if (cell.style.alignSelf === '' || cell.style.padding === '') fillCell(cell);
      const messages = reorderListText.read();
      const name = messages.handle(s.options.rowLabel?.(row) || String(rank + 1));
      if (handle.getAttribute('aria-label') !== name) handle.setAttribute('aria-label', name);
      const isOpen = menu.opened === rowId(row);
      if (handle.getAttribute('aria-expanded') !== String(isOpen)) setOpenerState(handle, isOpen);
      handle.toggleAttribute('data-disabled', !allowed());
      if (allowed()) {
        handle.removeAttribute('aria-disabled');
        handle.removeAttribute('title');
      } else {
        handle.setAttribute('aria-disabled', 'true');
        handle.title = messages.sorted;
      }
    },
  };
}

/**
 * Let lists and tables with `reorderColumn` (`reorder-column`) have rows that the user moves: by dragging a handle,
 * by its menu, or with Alt and the up or down arrow. Call it once, before the first of them is created. Without it
 * they have no handles, and a development build says so (SB416).
 */
export function enableReorderableRows(): void {
  provideRowReorder({ mount: mountRowReorder, withHandles: (columns) => withHandles(columns) });
}
