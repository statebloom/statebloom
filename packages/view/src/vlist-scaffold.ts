// The DOM scaffold `createVirtualList` decorates the caller's container with, and its exact undo.
import { html } from 'lit-html';
// The package's own batching `render()` wrapper, not lit-html's raw export.
import { render } from './render.js';
import { styleProperties, type StyleProperties } from './style-properties.js';
import type { Column } from './vlist-types.js';

/** The key of the column `VirtualListOptions.selectionColumn` puts first, and the class of its cells. */
export const SELECTION_COLUMN_KEY = 'sb-selection';

/**
 * The column layout every grid row (the header and each data row) carries inline, so the grid needs
 * no stylesheet to align its columns: each row is its own CSS grid whose tracks are the
 * container's `--vlist-cols` (set by `createTable`'s `gridTemplateColumns`), or equal shares when it
 * is unset, and a row clips what does not fit its fixed height. A row is as wide as the container and
 * no narrower than its tracks, so columns with a fixed or minimum width make the grid scroll sideways.
 * The selection column has a track of its own before them: wide enough for a finger, growing with the
 * reader's font size, and never under the 24px of WCAG 2.5.8.
 * A stylesheet themes the rest (`[data-vlist]` rows/cells: colour, borders, gaps, padding, the sticky
 * header's background).
 */
export function layoutGridRow(
  row: HTMLElement,
  columns: ReadonlyArray<{ readonly key: string }>
): void {
  row.style.display = 'grid';
  row.style.setProperty(
    'grid-template-columns',
    columns[0]?.key === SELECTION_COLUMN_KEY
      ? 'max(24px, 2.5rem) var(--vlist-cols, )'
      : 'var(--vlist-cols, none)'
  );
  row.style.gridAutoFlow = 'column';
  row.style.gridAutoColumns = 'minmax(0, 1fr)';
  row.style.alignItems = 'center';
  row.style.minWidth = 'min-content';
  // Not `hidden`, which makes the row a scroll container: a sticky cell could not stick in it.
  row.style.overflow = 'clip';
}

/**
 * Inline style of every header and body cell, applied with `styleProperties`: a track may shrink
 * below its content, and a cell never grows past its row. Text stays on one line and ends in an
 * ellipsis where it does not fit: rows have a fixed height, so wrapped text (with WCAG 1.4.12 text
 * spacing, say) would be cut off with no sign of it.
 */
export const CELL_STYLE: StyleProperties = {
  'max-height': '100%',
  'min-width': '0',
  overflow: 'hidden',
  'text-overflow': 'ellipsis',
  'white-space': 'nowrap',
};

/** What `mountVirtualListScaffold` returns: the nodes it added to the container (header row, row
 * layer, `aria-live` region, spacer) and `unmount` to remove them. */
export interface VListScaffold {
  readonly header: HTMLElement;
  /** A single row's worth of vertical space reserved for the header. */
  readonly headerHeight: number;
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
 * `layer` (the recycled data-row pool) as its own sticky, normal-flow sibling, so `layer`'s
 * per-row `translateY(pos * rowHeight)` formula is untouched; only `layer`'s own `top` gets a
 * one-time `headerHeight` offset to make room.
 *
 * Focus stays on the container and `aria-activedescendant` names what has focus inside it. The
 * selection model is row-granular (the cursor and the selection are row ranks or ids), so focus
 * is on a row by default. Left/Right move an active cell over the focused row's columns, so every
 * cell can be read, and `aria-activedescendant` then names that cell (it gets an id only while
 * active). Left from the first column puts focus back on the row, as the APG treegrid does for row
 * focus. Enter or F2 goes into the active cell: DOM focus moves to its control (vlist-cells.ts) or
 * its editor, and Escape brings it back to the container.
 */
export function mountVirtualListScaffold<Row>(
  container: HTMLElement,
  columns: ReadonlyArray<Column<Row>>,
  rowHeight: number,
  selectable: boolean,
  label: string | undefined
): VListScaffold {
  // Snapshot everything about to be touched on the caller's element so destroy() can restore it:
  // this widget decorates the container in place rather than owning a private inner element, so a
  // shared container (e.g. one with a caller-managed header/footer sibling) must come back
  // byte-for-byte, including attributes/styles that never existed before mount.
  const priorContainerAttrs: Readonly<Record<string, string | null>> = {
    'data-vlist': container.getAttribute('data-vlist'),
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
  };

  // The styling seam for theme CSS (the column layout itself is inline). Theme CSS keys off
  // `[data-vlist]`, never `[role='grid']`: other components that implement the WAI-ARIA APG grid
  // pattern (the StateBloom date picker's `<table role="grid">` calendar, the command palette) must
  // not inherit this widget's presentation. Per ADR-0008, ARIA is not a styling seam; `data-*` is.
  // Bare-presence attribute, snapshotted/restored like every other attribute this widget writes on
  // the caller's element.
  container.setAttribute('data-vlist', '');
  container.setAttribute('role', 'grid');
  if (label !== undefined) container.setAttribute('aria-label', label);
  if (selectable) container.setAttribute('aria-multiselectable', 'true');
  container.setAttribute('aria-colcount', String(columns.length));
  container.tabIndex = 0;
  container.style.position = 'relative';
  container.style.overflow = 'auto';

  // A single row's worth of vertical space reserved for the header. `layer`'s own `top` absorbs
  // this offset once here, so every pooled row's `translateY(pos * rowHeight)` (in `makeEntry` in
  // vlist-rows.ts) needs no header term.
  const headerHeight = rowHeight;
  const header = document.createElement('div');
  header.setAttribute('role', 'row');
  header.setAttribute('aria-rowindex', '1');
  header.style.position = 'sticky';
  header.style.top = '0';
  header.style.zIndex = '1';
  header.style.height = `${headerHeight}px`;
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
  layer.style.top = `${headerHeight}px`;
  layer.style.insetInlineStart = '0';
  layer.style.width = '100%';
  const live = document.createElement('div');
  live.setAttribute('aria-live', 'polite');
  live.style.position = 'absolute';
  live.style.width = '1px';
  live.style.height = '1px';
  live.style.overflow = 'hidden';
  live.style.clip = 'rect(0 0 0 0)';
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
    headerHeight,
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
    },
  };
}
