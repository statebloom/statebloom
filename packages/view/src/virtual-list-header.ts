// The header row's share of the grid's keyboard, for lists and tables. Every header that can be operated
// is registered here: the selection column's checkbox, and the sortable headers of `createTable`.
//
// The grid stays one Tab stop and focus stays on the container. Arrow Up from the first row moves to a
// header, Left/Right/Home/End move between the headers that CSS does not hide, Enter or Space operates
// one, and Arrow Down returns to the rows (the APG grid pattern). `aria-activedescendant` names the
// focused header. Without a header to operate there are no listeners.
import { listenPress } from './press-start.js';
import { resolveTextDirection } from './text-direction.js';
import { scrollActiveCellIntoView, scrollCellIntoView } from './virtual-list-cells.js';
import { keymapAction } from './virtual-list-keymap.js';
import { followViewport, scrollTo } from './virtual-list-rows.js';
import { selectIndex } from './virtual-list-selection.js';
import { nearestShown, shownIndex } from './virtual-list-shown.js';
import {
  isRendered,
  nameCursor,
  scrollIntoView,
  type VirtualListState,
} from './virtual-list-state.js';

/** A header that can be operated. */
export interface HeaderControl {
  readonly cell: HTMLElement;
  /** Operate it: a click, Enter or Space. */
  press(): void;
  /** What `aria-activedescendant` names, so it has an id: the cell, or the native control in it. */
  readonly target: HTMLElement;
}

/** The headers of one list that can be operated. */
export interface HeaderRow {
  /** Controls are added in column order. */
  add(control: HeaderControl): void;
  /** Leave a header that CSS has hidden since it got focus. */
  leaveHidden(): void;
  /** Name the focused header again, after the list may have named its cursor row. */
  refresh(): void;
}

/** Keys the grid maps without a Ctrl/Cmd chord; while the header row has focus it takes them. */
// not-ui-text: key names
const HEADER_NAV_KEYS: ReadonlySet<string> = /* @__PURE__ */ new Set([
  'ArrowUp',
  'ArrowDown',
  'ArrowLeft',
  'ArrowRight',
  'PageUp',
  'PageDown',
  'Home',
  'End',
  'Enter',
  ' ',
  'F2',
]);

/** Keys the grid maps under Ctrl/Cmd (without Shift); the header row takes them too. */
// not-ui-text: key names
const HEADER_CHORD_KEYS: ReadonlySet<string> = /* @__PURE__ */ new Set([
  'a',
  'A',
  'ArrowUp',
  'ArrowDown',
  'Home',
  'End',
  ' ',
]);

/** Make a header of the list operable, by its keys and by a click. */
export function addHeaderControl<Row>(s: VirtualListState<Row>, control: HeaderControl): void {
  s.headerRow ??= createHeaderRow(s);
  s.headerRow.add(control);
}

function createHeaderRow<Row>(s: VirtualListState<Row>): HeaderRow {
  const { container } = s;
  const controls: HeaderControl[] = [];
  /** The `cell` of each of `controls`. */
  const cells: HTMLElement[] = [];
  // Which control has the grid's focus, or null while the rows have it.
  let focused: number | null = null;
  // Where the next Arrow Up from the first row lands: the header last focused, else the first.
  let last = 0;

  // Mark the focused header as an active body cell is marked, and name it.
  const show = (): void => {
    cells.forEach((cell, i) => cell.toggleAttribute('data-active-cell', i === focused));
    if (focused !== null) {
      container.setAttribute('aria-activedescendant', controls[focused]!.target.id);
    }
  };

  // For a key that moves to a header. The other callers of `show` leave the user's scroll alone.
  const reveal = (): void => {
    show();
    if (focused === null) return;
    const cell = cells[focused]!;
    scrollCellIntoView(container, cell);
    // It may have scrolled away above the rows. A header can be higher than the grid, a cell within it low.
    if (!s.headerSticks) scrollTo(s, cell.offsetTop - s.headerHeight);
  };

  // The attribute is removed only while it still names the header: a gesture that moved the cursor in
  // the list has already pointed it at a row.
  const leave = (): void => {
    if (focused === null) return;
    const { id } = controls[focused]!.target;
    focused = null;
    show();
    if (container.getAttribute('aria-activedescendant') === id) {
      container.removeAttribute('aria-activedescendant');
    }
  };

  // Focus returns to the cursor row, or to its active cell, and the selection is left alone. A cursor
  // row outside the rendered slice is brought back.
  const returnToRows = (): void => {
    leave();
    const rank = s.selected.peek();
    if (isRendered(s, rank)) {
      nameCursor(s);
      // Rendered, but perhaps below a header that scrolls and has filled the grid.
      scrollIntoView(s, rank);
      followViewport(s);
    } else selectIndex(s, rank);
    // The header keys may have scrolled the grid away from the column of the active cell.
    scrollActiveCellIntoView(s);
  };

  const leaveHidden = (): void => {
    if (focused === null) return;
    const next = nearestShown(cells, focused);
    if (next === focused) return;
    if (next < 0) {
      returnToRows();
      return;
    }
    focused = last = next;
    show();
  };

  // A capture listener: it runs before the list's own keydown handler on the same element, so a key
  // taken here never moves the cursor row, edits, or selects.
  const onKeydown = (e: KeyboardEvent): void => {
    // A click can put focus on the native control itself.
    const inside = controls.findIndex(({ cell, target }) => target !== cell && target === e.target);
    if ((inside < 0 && e.target !== container) || e.defaultPrevented || e.altKey) return;
    leaveHidden();
    const chord = e.ctrlKey || e.metaKey;
    if (inside < 0 && focused === null) {
      // Arrow Up from the first row enters the header row. An open cell editor owns its keys.
      if (e.key !== 'ArrowUp' || chord || e.shiftKey) return;
      if (s.selected.peek() !== 0 || s.editing.peek() !== null) return;
      // From a cell, to the header above it when that one can be operated.
      const active = s.activeColumn.peek();
      const column = s.header.children[s.columns.findIndex(({ key }) => key === active)];
      const above = cells.indexOf(column as HTMLElement);
      const next = nearestShown(cells, above >= 0 ? above : last);
      if (next < 0) return; // every one is hidden
      e.preventDefault();
      focused = last = next;
      reveal();
      return;
    }
    const taken = chord
      ? !e.shiftKey && HEADER_CHORD_KEYS.has(e.key)
      : HEADER_NAV_KEYS.has(e.key) || keymapAction(s.options.keymap, e) !== undefined;
    if (!taken) return;
    if (inside >= 0) {
      // Space is the control's own. For any other key the grid takes focus back, on this header.
      if (e.key === ' ' || chord || e.shiftKey) return;
      container.focus({ preventScroll: true });
      s.live.textContent = ''; // the cursor row, which has no focus
      focused = last = inside;
    }
    e.preventDefault();
    e.stopImmediatePropagation();
    if (chord || e.shiftKey || focused === null) return;
    switch (e.key) {
      case 'ArrowLeft':
      case 'ArrowRight': {
        const forward = resolveTextDirection(container) === 'rtl' ? 'ArrowLeft' : 'ArrowRight';
        const step = e.key === forward ? 1 : -1;
        const next = shownIndex(cells, focused + step, step);
        if (next >= 0) focused = next;
        break;
      }
      case 'Home':
        focused = shownIndex(cells, 0, 1);
        break;
      case 'End':
        focused = shownIndex(cells, cells.length - 1, -1);
        break;
      case 'ArrowDown':
        returnToRows();
        return;
      case 'Enter':
      case ' ':
        if (!e.repeat) controls[focused]!.press();
        show();
        return;
      default:
        show();
        return;
    }
    last = focused;
    reveal();
  };

  // Focus entering or leaving the grid, and a press on a row, all hand focus back to the rows.
  container.addEventListener('keydown', onKeydown, true);
  container.addEventListener('focus', leave);
  container.addEventListener('blur', leave);
  const stopPresses = listenPress(container, (e) => {
    if ((e.target as Element | null)?.closest?.('[data-rowindex]')) leave();
  });
  s.disposers.push(() => {
    container.removeEventListener('keydown', onKeydown, true);
    container.removeEventListener('focus', leave);
    container.removeEventListener('blur', leave);
    stopPresses();
  });

  return {
    add(control) {
      const index = controls.push(control) - 1;
      const { cell, target } = control;
      cells.push(cell);
      // A native control has changed its own state by the time it reports it.
      target.addEventListener(target === cell ? 'click' : 'change', () => {
        // With focus in the grid, this header becomes the focused one.
        if (container.matches(':focus')) {
          focused = last = index;
          show();
        }
        control.press();
        if (focused !== null) show();
      });
    },
    leaveHidden,
    refresh() {
      if (focused !== null) show();
    },
  };
}
