// The opt-in `VirtualListOptions.keymap`: its key names, and the row preview its preview key drives.
// `runKeymapKey` in virtual-list-input.ts runs its keys.
import { rowAt, type VirtualListState } from './virtual-list-state.js';
import type { VirtualListKeymap } from './virtual-list-types.js';

/** A press of the preview key at least this long (ms) is a hold; a shorter one is a tap. */
const HOLD_MS = 400;

/** Whether `e` is the key `name` names (see {@link VirtualListKeymap}), letter case aside. */
function matchesKey(name: string, e: KeyboardEvent): boolean {
  const key = e.key === ' ' ? 'space' : e.key.toLowerCase();
  return name.toLowerCase() === (e.shiftKey ? `shift+${key}` : key);
}

/** Which of the keymap's own keys `e` is, if any. A key named as both is the preview key. */
export function keymapAction<Row>(
  keymap: VirtualListKeymap<Row> | undefined,
  e: KeyboardEvent
): 'preview' | 'toggle' | undefined {
  if (!keymap || e.ctrlKey || e.metaKey || e.altKey) return undefined;
  if (keymap.preview && matchesKey(keymap.preview.key, e)) return 'preview';
  return keymap.toggleSelection?.some((name) => matchesKey(name, e)) ? 'toggle' : undefined;
}

/** The preview key went down: open the preview, or start the press that closes the open one. */
export function pressPreview<Row>(s: VirtualListState<Row>, e: KeyboardEvent): void {
  if (s.count === 0) return;
  s.previewPress = { at: e.timeStamp, code: e.code, held: s.preview !== null };
  if (!s.preview) showPreview(s);
}

function showPreview<Row>(s: VirtualListState<Row>): void {
  const rank = s.selected.peek();
  const row = rowAt(s, rank);
  s.preview = { rank, row };
  s.options.keymap?.preview?.onPreview(rank, row, true);
}

/**
 * Point an open preview at the cursor after the cursor moved or a delta was applied. A row that only
 * left the data window (the list was scrolled away from it) stays previewed.
 */
export function followPreview<Row>(s: VirtualListState<Row>): void {
  if (!s.preview) return;
  const rank = s.selected.peek();
  const row = rowAt(s, rank);
  if (rank >= s.count) closePreview(s);
  else if (rank !== s.preview.rank || (row && row !== s.preview.row)) showPreview(s);
}

/**
 * Close the preview, if one is open. A key still holding it stays recorded until it goes up, so its
 * auto-repeat is still swallowed.
 */
export function closePreview<Row>(s: VirtualListState<Row>): void {
  const shown = s.preview;
  s.preview = null;
  if (shown) s.options.keymap?.preview?.onPreview(shown.rank, shown.row, false);
}

/**
 * The preview key went up, or (a blur) the grid lost focus while it was down. A tap that opened the
 * preview leaves it open; the end of a hold, and a tap on an open preview, close it.
 */
export function endPreviewPress<Row>(
  s: VirtualListState<Row>,
  e: FocusEvent | KeyboardEvent
): void {
  const press = s.previewPress;
  if (!press) return;
  // By physical key: `key` changes when Shift goes up before the key it modified.
  if ('code' in e && e.code !== press.code) return;
  s.previewPress = null;
  if (e.type === 'keyup' && !press.held && e.timeStamp - press.at < HOLD_MS) return;
  closePreview(s);
}
