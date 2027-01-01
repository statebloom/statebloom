// Pure identity decision core for the virtual list. When `rowId` is provided, every
// position-changing delta re-keys the roving cursor, the range anchor and the open inline editor
// from rank to row identity: each stored rank is resolved back to the id it named before the delta
// and forward to that id's new rank, through one `WindowIdentity` for each side of the delta. The
// multi-selection is keyed by id outright and only its last-known ranks are carried across deltas
// (`trackSelection`). Everything here is pure (no signal reads, no DOM writes, no
// `onSelectionChange`); the `virtual-list-*` shell reads current state, calls these, and applies the results.

import { clamp } from './virtual-list-layout.js';
import {
  countRanks,
  hasRank,
  ranksBefore,
  type RankRanges,
  takeRanks,
} from './virtual-list-ranks.js';

/** The id of the row at a rank: what is read of a map from ranks to ids, without building one. */
type IdByRank = Pick<ReadonlyMap<number, string>, 'get' | 'has'>;

/**
 * One window's row identities plus the result size it was cut from. A null (unhydrated) row has no
 * identity and is in neither lookup. `idByRank` reads the row; `rankById` indexes the window the first
 * time it is asked, so one `WindowIdentity` serves everything that follows rows across a delta.
 */
export interface WindowIdentity {
  readonly count: number;
  readonly idByRank: IdByRank;
  readonly length: number;
  readonly rankById: ReadonlyMap<string, number>;
  readonly start: number;
}

export function windowIdentity<Row>(
  rows: ReadonlyArray<Row | null>,
  start: number,
  count: number,
  rowId: (r: Row) => string
): WindowIdentity {
  let index: Map<string, number> | undefined;
  return {
    count,
    idByRank: {
      get(rank) {
        const row = rows[rank - start];
        return row ? rowId(row) : undefined;
      },
      has: (rank) => Boolean(rows[rank - start]),
    },
    length: rows.length,
    get rankById() {
      if (index === undefined) {
        index = new Map();
        for (let i = 0; i < rows.length; i++) {
          const row = rows[i];
          if (row) index.set(rowId(row), start + i);
        }
      }
      return index;
    },
    start,
  };
}

/**
 * The ranks of a few rows: one pass over the window that ends once it has met every one of `ids`, and no
 * index of the whole window. An id the window does not hold is not in the result.
 */
export function findRanks(
  w: WindowIdentity,
  ids: Iterable<string | undefined>
): ReadonlyMap<string, number> {
  const wanted = new Set(ids);
  wanted.delete(undefined);
  const ranks = new Map<string, number>();
  for (let i = 0; i < w.length && ranks.size < wanted.size; i++) {
    const id = w.idByRank.get(w.start + i);
    if (id !== undefined && wanted.has(id)) ranks.set(id, w.start + i);
  }
  return ranks;
}

/**
 * What a step did to the rows on the screen. `kept` = every row is at the rank it was shown at;
 * `reranked` = the rows are in another order, and `from` has the rank each was shown at, by the rank it is
 * shown at now; `replaced` = rows came or went (an insert, a removal, a filter, another page).
 */
export type ShownStep =
  | { readonly kind: 'kept' }
  | { readonly from: ReadonlyMap<number, number>; readonly kind: 'reranked' }
  | { readonly kind: 'replaced' };

/**
 * Compare the rows a list showed with those it shows now. Each side is the rendered part of a window, so
 * this costs O(shown rows), whatever the length of the list.
 *
 * A re-rank can bring a row into view and push another out, which looks like an insert from here. The result
 * size tells them apart, and most of the rows have to be the same ones: among strangers, the movement of a
 * few says nothing.
 */
export function shownStep(before: WindowIdentity, after: WindowIdentity): ShownStep {
  const from = new Map<number, number>();
  let moved = false;
  let shown = 0;
  for (let rank = after.start; rank < after.start + after.length; rank++) {
    const id = after.idByRank.get(rank);
    if (id === undefined) continue;
    shown += 1;
    const was = before.rankById.get(id);
    if (was === undefined) continue;
    from.set(rank, was);
    moved ||= was !== rank;
  }
  if (!moved) return { kind: from.size === shown ? 'kept' : 'replaced' };
  const most = Math.max(shown, before.rankById.size);
  const reranked = from.size === most || (before.count === after.count && from.size * 2 > most);
  return reranked ? { from, kind: 'reranked' } : { kind: 'replaced' };
}

/** Current (pre-delta) roving cursor and range anchor fed into the identity remap. */
export interface CursorRemapInput {
  readonly anchor: number;
  readonly cursor: number;
}

/**
 * Remap result. `cursorChanged` tells the shell whether to write the signal (and the
 * `aria-activedescendant` attribute) at all. `anchor` is always the value to assign (it's a plain
 * variable, so an unconditional self-assignment is free).
 */
export interface CursorRemapResult {
  readonly anchor: number;
  readonly cursor: number;
  readonly cursorChanged: boolean;
}

/**
 * Remap the roving cursor and the range anchor to row identity across a position-changing delta.
 * Pure: no signal/DOM access. Cursor: follows its id; if the id was tracked but is no longer
 * resolvable it clamps into `[0, max(0, count-1)]`. A cursor whose rank had no tracked identity at
 * all is left completely alone (`cursorChanged: false`). Anchor: follows its id when both lookups
 * hit, else stays put (no clamp). The multi-selection is tracked by {@link trackSelection} instead.
 */
export function remapCursorIdentity(
  prev: CursorRemapInput,
  prevIdByRank: IdByRank,
  nextRankById: ReadonlyMap<string, number>,
  count: number
): CursorRemapResult {
  let cursor = prev.cursor;
  let cursorChanged = false;
  const cursorId = prevIdByRank.get(prev.cursor);
  if (cursorId !== undefined) {
    const next = nextRankById.get(cursorId);
    const nextCursor = next !== undefined ? next : clamp(prev.cursor, 0, Math.max(0, count - 1));
    if (nextCursor !== prev.cursor) {
      cursor = nextCursor;
      cursorChanged = true;
    }
  }
  let anchor = prev.anchor;
  const anchorId = prevIdByRank.get(prev.anchor);
  if (anchorId !== undefined) {
    const next = nextRankById.get(anchorId);
    if (next !== undefined) anchor = next;
  }
  return { anchor, cursor, cursorChanged };
}

/**
 * The multi-selection. Membership is `all` XOR "keyed": in the normal mode the keys
 * are the selection; after `selectAll()` (`all: true`) every row of the result is selected and the
 * keys are the rows the user deselected since, so select-all never materialises one entry per row.
 *
 * With `rowId`, the ids are the source of truth: each maps to the rank the row was last observed at,
 * or null once a delta showed that position may have changed while the row was out of view. `ranks`
 * then holds only ranks picked before their row was ever delivered; the first row delivered at such
 * a rank takes its place by id. Without `rowId`, `ranks` is the whole key set and `ids` stays empty.
 * So a range over rows that are not loaded has a few numbers, whatever its length.
 */
export interface SelectionModel {
  readonly all: boolean;
  readonly ids: ReadonlyMap<string, number | null>;
  readonly ranks: RankRanges;
}

export const EMPTY_SELECTION: SelectionModel = { all: false, ids: new Map(), ranks: [] };

/** True when nothing is explicitly selected (the cursor fallback applies). */
export function isSelectionEmpty(sel: SelectionModel): boolean {
  return !sel.all && sel.ids.size === 0 && sel.ranks.length === 0;
}

/** Whether the row at `rank` (with identity `id`, when known) is selected. */
export function selectionHas(sel: SelectionModel, rank: number, id: string | undefined): boolean {
  const keyed = (id !== undefined && sel.ids.has(id)) || hasRank(sel.ranks, rank);
  return sel.all !== keyed;
}

/** True when the window holds a hydrated row at every rank of the result: an id it lacks is gone. */
export function holdsWholeResult(w: WindowIdentity): boolean {
  if (w.start !== 0 || w.length < w.count) return false;
  for (let rank = 0; rank < w.count; rank++) if (!w.idByRank.has(rank)) return false;
  return true;
}

/**
 * True when the step from `prev` to `next` shows that rows changed position: the result size
 * changed, a row seen in both windows moved, or a rank both windows cover lost its row. A plain
 * scroll over unchanged data shows none of these.
 */
export function positionsShifted(prev: WindowIdentity, next: WindowIdentity): boolean {
  if (prev.count !== next.count) return true;
  const end = next.start + next.length;
  const outside: string[] = [];
  for (let rank = prev.start; rank < prev.start + prev.length; rank++) {
    const id = prev.idByRank.get(rank);
    if (id === undefined) continue;
    if (rank < next.start || rank >= end) outside.push(id);
    else if (next.idByRank.get(rank) !== id) return true;
  }
  return outside.some((id) => next.rankById.has(id));
}

/**
 * Replace the ranks in `ranks` that `w` has a row for with its id, put into `ids`. Returns the ranks left:
 * those with no row yet, up to the end of the result.
 */
export function resolveRanks(
  ranks: RankRanges,
  w: WindowIdentity,
  ids: Map<string, number | null>
): RankRanges {
  return takeRanks(ranksBefore(ranks, w.count), w.start, w.start + w.length, (rank) => {
    const id = w.idByRank.get(rank);
    if (id === undefined) return false;
    if (!ids.has(id)) ids.set(id, rank);
    return true;
  });
}

/** {@link trackSelection}'s result; `selection` is the input object when nothing changed. */
export interface SelectionTrack {
  readonly changed: boolean;
  readonly selection: SelectionModel;
}

/**
 * Carry an id-keyed selection across one delta. Pure: no signal/DOM access.
 *
 * A selected id is removed only on positive evidence that its row left the result: the new window
 * holds the whole result and the id is not in it. Otherwise the id stays selected; its rank follows
 * the row while it is windowed, is kept while it is out of view and nothing shows a shift, and
 * becomes unknown (null) once a delta shows positions changed or another row took that rank. A
 * rank-keyed entry is replaced by the id of the row first delivered at it, and dropped when the
 * result no longer reaches that rank. `changed` is true when any id, known rank or rank key changed.
 */
export function trackSelection(
  sel: SelectionModel,
  prev: WindowIdentity,
  next: WindowIdentity
): SelectionTrack {
  if (sel.ids.size === 0 && sel.ranks.length === 0) return { changed: false, selection: sel };
  const whole = holdsWholeResult(next);
  const shifted = positionsShifted(prev, next);
  const end = next.start + next.length;
  let changed = false;
  const ids = new Map<string, number | null>();
  for (const [id, known] of sel.ids) {
    const windowed = next.rankById.get(id);
    let rank: number | null;
    if (windowed !== undefined) rank = windowed;
    else if (whole) {
      changed = true; // the window is the whole result and the row is not in it: it was removed
      continue;
    } else if (known === null || shifted || known >= next.count) rank = null;
    else if (known >= next.start && known < end && next.idByRank.has(known)) rank = null;
    else rank = known;
    if (rank !== known) changed = true;
    ids.set(id, rank);
  }
  const ranks = resolveRanks(sel.ranks, next, ids);
  if (countRanks(ranks) !== countRanks(sel.ranks)) changed = true;
  return { changed, selection: changed ? { ...sel, ids, ranks } : sel };
}

/**
 * Remap decision for the open inline editor. `keep` = no-op (no editor, or its id was off the prior
 * window, or its row stayed at the same rank); `close` = the edited row's id vanished from the
 * window/result set (the shell calls `endEdit()` and never guesses a replacement); `move` = the row
 * is still present at a different rank (the shell re-seeds the editor at `rank`, same column).
 */
export type EditingRemap =
  | { readonly action: 'keep' }
  | { readonly action: 'close' }
  | { readonly action: 'move'; readonly rank: number };

/**
 * Re-key the open inline editor to row identity across a position-changing delta. Pure: no
 * signal/DOM access. A null editor or an editor whose rank names no tracked id stays put; a
 * still-present row at a new rank moves; a vanished id closes. `prevIdByRank` only holds entries
 * for non-null rows, so a rank whose row was not hydrated names no id.
 */
export function remapEditingIdentity(
  edit: { readonly columnKey: string; readonly rank: number } | null,
  prevIdByRank: IdByRank,
  nextRankById: ReadonlyMap<string, number>
): EditingRemap {
  if (!edit) return { action: 'keep' };
  const id = prevIdByRank.get(edit.rank);
  if (id === undefined) return { action: 'keep' }; // edited row wasn't in the prior window
  const nextRank = nextRankById.get(id);
  if (nextRank === undefined) return { action: 'close' }; // row left the window/result set
  if (nextRank === edit.rank) return { action: 'keep' }; // stayed at the same rank
  return { action: 'move', rank: nextRank };
}
