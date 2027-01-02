// The DOM scaffold `createVirtualList` decorates the caller's container with, and its exact undo.
import { html } from 'lit-html';
// The package's own batching `render()` wrapper, not lit-html's raw export.
import { render } from './render.js';
import { styleProperties, type StyleProperties } from './style-properties.js';
import type { VirtualListColumn } from './virtual-list-types.js';

/**
 * The pressed look of a data row and of a sortable header cell: a tint, and under forced colors, which
 * drop it, an inset outline. `:active` matches every ancestor of what is pressed, so the rule leaves out
 * a press on a control inside (a role, a tab stop or a native control; not the cell itself). Painted only
 * with the `@statebloom/ui` stylesheet or a Tailwind build that reads this package.
 */
export const PRESSABLE_CLASS =
  'sb:[&:active:not(:has(:is(a,button,input,select,textarea,label,summary,[role],[tabindex]):not([role=gridcell]):active))]:bg-[color:var(--sb-surface-muted)] sb:forced-colors:[&:active:not(:has(:is(a,button,input,select,textarea,label,summary,[role],[tabindex]):not([role=gridcell]):active))]:[outline:2px_solid_Highlight] sb:forced-colors:[&:active:not(:has(:is(a,button,input,select,textarea,label,summary,[role],[tabindex]):not([role=gridcell]):active))]:[outline-offset:-2px]';

/** The key of the column `VirtualListOptions.selectionColumn` puts first, and the class of its cells. */
export const SELECTION_COLUMN_KEY = 'sb-selection';

/** The key of the column `VirtualListOptions.reorderColumn` adds, and the class of its cells. */
export const REORDER_COLUMN_KEY = 'sb-reorder';

/** Whether the list adds the column `key` itself. */
const isOwnColumn = (key: string | undefined): boolean =>
  key === SELECTION_COLUMN_KEY || key === REORDER_COLUMN_KEY;

interface Keyed {
  readonly key: string;
}

/** How many columns of the list's own are before those of the application. */
export const countLeading = (columns: readonly Keyed[]): number =>
  Math.max(
    0,
    columns.findIndex(({ key }) => !isOwnColumn(key))
  );

/** Whether the last column is the one with the handles. */
export const hasHandleLast = (columns: readonly Keyed[]): boolean =>
  columns.length > 1 && columns.at(-1)!.key === REORDER_COLUMN_KEY;

/** How many columns of the application the page shows, for a list with a track after equal ones. */
export const SHOWN_COLUMNS = '--sb-virtual-list-shown-columns';

/**
 * The column layout every grid row (the header and each data row) carries inline, so the grid needs
 * no stylesheet to align its columns: each row is its own CSS grid whose tracks are the
 * container's `--sb-virtual-list-columns` (set by `createTable`'s `gridTemplateColumns`), or equal shares when it
 * is unset, and a row clips what does not fit its fixed height. A row is as wide as the container and
 * no narrower than its tracks, so columns with a fixed or minimum width make the grid scroll sideways.
 * A column of the list's own has a track beside them: wide enough for a finger, growing with the reader's font
 * size, and never under the 24px of WCAG 2.5.8.
 * A stylesheet themes the rest (`[data-virtual-list]` rows/cells: colour, borders, gaps, padding, the sticky
 * header's background).
 */
export function layoutGridRow(
  row: HTMLElement,
  columns: ReadonlyArray<{ readonly key: string }>
): void {
  row.style.display = 'grid';
  const own = 'max(24px, 2.5rem)';
  const leading = countLeading(columns);
  let tracks = `var(--sb-virtual-list-columns, ${leading > 0 ? '' : 'none'})`;
  if (hasHandleLast(columns)) {
    // Equal tracks that a grid adds by itself come after all others, so here they are written out.
    const equal = `repeat(var(${SHOWN_COLUMNS}, ${columns.length - leading - 1}), minmax(0, 1fr))`;
    tracks = `var(--sb-virtual-list-columns, ${equal}) ${own}`;
  }
  row.style.setProperty('grid-template-columns', `${`${own} `.repeat(leading)}${tracks}`);
  row.style.gridAutoFlow = 'column';
  row.style.gridAutoColumns = 'minmax(0, 1fr)';
  row.style.alignItems = 'center';
  row.style.minWidth = 'min-content';
  // Not `hidden`, which makes the row a scroll container: a sticky cell could not stick in it.
  row.style.overflow = 'clip';
}

/** Set to `normal` on the container of a list whose rows grow (growing-rows.ts), so that text wraps. */
export const WHITE_SPACE = '--sb-virtual-list-white-space';

/**
 * Inline style of every header and body cell, applied with `styleProperties`: a track may shrink
 * below its content, and a cell never grows past its row. In rows of a fixed height text stays on one line
 * and ends in an ellipsis where it does not fit: wrapped text (with WCAG 1.4.12 text spacing, say) would
 * be cut off with no sign of it.
 */
export const CELL_STYLE: StyleProperties = {
  'max-height': '100%',
  'min-width': '0',
  overflow: 'hidden',
  'text-overflow': 'ellipsis',
  'white-space': `var(${WHITE_SPACE}, nowrap)`,
};

/** What `mountVirtualListScaffold` returns: the nodes it added to the container (header row, row
 * layer, `aria-live` region, spacer) and `unmount` to remove them. */
export interface VirtualListScaffold {
  readonly header: HTMLElement;
  readonly layer: HTMLElement;
  readonly live: HTMLElement;
  readonly spacer: HTMLElement;
  /** Remove every node this scaffold added and restore the container's prior attributes/styles. */
  unmount(): void;
}

/**
 * ARIA grid semantics. A `selectable` list has multi-selection (Ctrl/Cmd+click, Ctrl/Cmd+Arrow then
 * Space, Shift-range, Ctrl+A) and advertises it with `aria-multiselectable`. `aria-colcount`/`aria-colindex` give each gridcell
 * real column identity. A `role="columnheader"` header row is built below: it lives outside
 * `layer` (the recycled data-row pool) as its own sticky, normal-flow sibling, so a row's offset has
 * no header term; only `layer`'s own `top` makes room for it. Both that offset and the header's height
 * are left to virtual-list-row-height.ts, which knows the row height.
 *
 * Focus stays on the container and `aria-activedescendant` names what has focus inside it. The
 * selection model is row-granular (the cursor and the selection are row ranks or ids), so focus
 * is on a row by default. Left/Right move an active cell over the focused row's columns, so every
 * cell can be read, and `aria-activedescendant` then names that cell (it gets an id only while
 * active). Left from the first column puts focus back on the row, as the APG treegrid does for row
 * focus. Enter or F2 goes into the active cell: DOM focus moves to its control (virtual-list-cells.ts) or
 * its editor, and Escape brings it back to the container.
 */
export function mountVirtualListScaffold<Row>(
  container: HTMLElement,
  columns: ReadonlyArray<VirtualListColumn<Row>>,
  selectable: boolean,
  label: string | undefined
): VirtualListScaffold {
  // Snapshot everything about to be touched on the caller's element so dispose() can restore it:
  // this widget decorates the container in place rather than owning a private inner element, so a
  // shared container (e.g. one with a caller-managed header/footer sibling) must come back
  // byte-for-byte, including attributes/styles that never existed before mount.
  const priorContainerAttrs: Readonly<Record<string, string | null>> = {
    'data-virtual-list': container.getAttribute('data-virtual-list'),
    role: container.getAttribute('role'),
    'aria-multiselectable': container.getAttribute('aria-multiselectable'),
    'aria-colcount': container.getAttribute('aria-colcount'),
    'aria-rowcount': container.getAttribute('aria-rowcount'),
    'aria-activedescendant': container.getAttribute('aria-activedescendant'),
    tabindex: container.getAttribute('tabindex'),
    // Only when this list writes it: a caller's own name is not ours to restore.
    ...(label === undefined ? {} : { 'aria-label': container.getAttribute('aria-label') }),
  };
  const priorContainerStyle = {
    position: container.style.position,
    overflow: container.style.overflow,
    overflowAnchor: container.style.overflowAnchor,
    scrollPaddingInlineEnd: container.style.scrollPaddingInlineEnd,
    scrollPaddingInlineStart: container.style.scrollPaddingInlineStart,
  };

  // The styling seam for theme CSS (the column layout itself is inline). Theme CSS keys off
  // `[data-virtual-list]`, never `[role='grid']`: other components that implement the WAI-ARIA APG grid
  // pattern (the StateBloom date picker's `<table role="grid">` calendar, the command palette) must
  // not inherit this widget's presentation. Per ADR-0008, ARIA is not a styling seam; `data-*` is.
  // Bare-presence attribute, snapshotted/restored like every other attribute this widget writes on
  // the caller's element.
  container.setAttribute('data-virtual-list', '');
  container.setAttribute('role', 'grid');
  if (label !== undefined) container.setAttribute('aria-label', label);
  if (selectable) container.setAttribute('aria-multiselectable', 'true');
  container.setAttribute('aria-colcount', String(columns.length));
  container.tabIndex = 0;
  container.style.position = 'relative';
  container.style.overflow = 'auto';

  const header = document.createElement('div');
  header.setAttribute('role', 'row');
  header.setAttribute('aria-rowindex', '1');
  header.style.position = 'sticky';
  header.style.top = '0';
  header.style.zIndex = '1';
  layoutGridRow(header, columns);
  render(
    html`${columns.map(
      (c, colIndex) =>
        html`<span
          role="columnheader"
          class="cell ${c.key}"
          ${styleProperties(CELL_STYLE)}
          aria-colindex=${colIndex + 1}
          >${c.header ?? ''}</span
        >`
    )}`,
    header
  );
  const spacer = document.createElement('div');
  spacer.setAttribute('aria-hidden', 'true');
  const layer = document.createElement('div');
  layer.style.position = 'absolute';
  layer.style.insetInlineStart = '0';
  layer.style.width = '100%';
  const live = document.createElement('div');
  live.setAttribute('aria-live', 'polite');
  live.style.position = 'absolute';
  live.style.width = '1px';
  live.style.height = '1px';
  live.style.overflow = 'hidden';
  live.style.clipPath = 'inset(50%)';
  container.append(header, spacer, layer);
  // The visually-hidden announcer is mounted as a sibling of the grid, never a child. Its
  // aria-live attribute makes axe treat it as an owned content element, and aria-required-children
  // flags any non-row owned child of an empty `role="grid"` as "unallowed", a violation that fires
  // before aria-busy is even considered. Kept out of the grid's subtree, an empty/loading grid has
  // no unallowed child, so it never violates (at worst axe marks it incomplete via reviewEmpty).
  // Falls back to a child only when the container is detached (no parent to host the sibling).
  if (container.parentNode) container.after(live);
  else container.append(live);

  return {
    header,
    layer,
    live,
    spacer,
    unmount() {
      // Remove only what this instance added (header/spacer/layer), not `replaceChildren()`: the
      // container may be shared with a caller-managed header/footer sibling.
      header.remove();
      spacer.remove();
      layer.remove();
      live.remove(); // the announcer is a sibling, not a child of `container`
      for (const [name, value] of Object.entries(priorContainerAttrs)) {
        if (value === null) container.removeAttribute(name);
        else container.setAttribute(name, value);
      }
      container.style.position = priorContainerStyle.position;
      container.style.overflow = priorContainerStyle.overflow;
      container.style.overflowAnchor = priorContainerStyle.overflowAnchor;
      container.style.scrollPaddingInlineEnd = priorContainerStyle.scrollPaddingInlineEnd;
      container.style.scrollPaddingInlineStart = priorContainerStyle.scrollPaddingInlineStart;
    },
  };
}
