// Type-ahead over a set of items (WAI-ARIA APG "Listbox" and "Menu" keyboard interaction), shared by
// the menus (`overlays/menu-tree.ts`), the listbox model of `roving-tabindex-controller.ts` and
// `overlays/select.ts`.

/** How long a pause ends a type-ahead run. */
const TYPE_AHEAD_RESET_MS = 700;

/** An item's label: `aria-label` when it has one, otherwise its text without `aria-hidden` children or
 * comments (a rendered template leaves markers), with whitespace collapsed. */
function itemLabel(item: HTMLElement): string {
  let text = item.getAttribute('aria-label') ?? '';
  if (!text) {
    for (const node of item.childNodes) {
      if (node.nodeType === Node.COMMENT_NODE) continue;
      if (
        node.nodeType === Node.ELEMENT_NODE &&
        (node as Element).getAttribute('aria-hidden') === 'true'
      ) {
        continue;
      }
      text += node.textContent ?? '';
    }
  }
  return text.replaceAll(/\s+/g, ' ').trim();
}

/**
 * The type-ahead buffer of one set of items. `match` returns the index of the item to move to for a
 * typing key press, or null when the key is not a typing key or no label matches. A single new
 * character, or the same character repeated, searches from the item after `current` and wraps, so
 * repeating it cycles through the matches; a longer run of different characters is a prefix that may
 * keep the current item. An item `skip` answers true for is never matched. The caller has already
 * returned on Ctrl, Meta and Alt chords.
 */
export class TypeAhead {
  #buffer = '';
  #at = 0;

  /**
   * True for a key press that types a character: one printable character other than Space, which
   * activates an item, except in a running search, where it is part of the label.
   */
  public takes(event: KeyboardEvent): boolean {
    if (event.key.length !== 1 || event.isComposing) return false;
    return (
      event.key !== ' ' ||
      (this.#buffer !== '' && performance.now() - this.#at <= TYPE_AHEAD_RESET_MS)
    );
  }

  public match(
    event: KeyboardEvent,
    items: readonly HTMLElement[],
    current: number,
    skip?: (item: HTMLElement) => boolean
  ): number | null {
    if (!this.takes(event)) return null;
    const now = performance.now();
    const char = event.key.toLocaleLowerCase();
    this.#buffer = now - this.#at > TYPE_AHEAD_RESET_MS ? char : this.#buffer + char;
    this.#at = now;
    const repeated = Array.from(this.#buffer).every((c) => c === char);
    const needle = repeated ? char : this.#buffer;
    const start = repeated ? current + 1 : Math.max(current, 0);
    const count = items.length;
    for (let i = 0; i < count; i += 1) {
      const index = (start + i) % count;
      const item = items[index];
      if (item && !skip?.(item) && itemLabel(item).toLocaleLowerCase().startsWith(needle)) {
        return index;
      }
    }
    return null;
  }

  /** Forget the typed characters, e.g. when another menu level opens. */
  public reset(): void {
    this.#buffer = '';
    this.#at = 0;
  }
}
