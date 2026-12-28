// lit-html's `repeat()` with one correction: a removed row leaves no node behind. Shared by
// `keyedRepeat` (template-directives.ts) and the toast stack; a leaf module, so an entry that needs
// only this does not load the other directives.
//
// lit-html puts two comment markers around each row. `removePart` (lit-html@3.3.3,
// `directive-helpers.js`) clears what is between them and removes the first; nothing removes the
// second, so a list that lives long and changes often would grow by one comment per removed row.
// This subclass runs lit-html's own update and then removes the second marker of each row that
// update took out. It uses only lit-html's documented API (`getDirectiveClass`,
// `getCommittedValue`, `ChildPart.startNode`/`endNode`), and does nothing once lit-html removes the
// marker itself.
import type { ChildPart } from 'lit-html';
import { directive } from 'lit-html/directive.js';
import { getCommittedValue, getDirectiveClass } from 'lit-html/directive-helpers.js';
import {
  repeat as litRepeat,
  type ItemTemplate,
  type KeyFn,
  type RepeatDirective,
} from 'lit-html/directives/repeat.js';

// lit-html exports the class of `repeat` as a type only; a directive result carries it.
const LitRepeat = /* @__PURE__ */ getDirectiveClass(
  /* @__PURE__ */ litRepeat([], String)
) as unknown as typeof RepeatDirective;

class Repeat extends LitRepeat {
  /** Read by `render()`: the caller passed each row through `processValue`, so it is not walked again. */
  static readonly rowsWalked = true;

  override update<T>(
    part: ChildPart,
    args: [Iterable<T>, KeyFn<T> | ItemTemplate<T>, ItemTemplate<T>]
  ) {
    // The rows of the last render. During the update lit-html sets the entry of a row it moved to
    // `null`, and it stores the new rows in another array.
    const rows = getCommittedValue(part);
    const result = super.update(part, args);
    if (Array.isArray(rows)) {
      for (const row of rows as (ChildPart | null)[]) {
        // A removed row's first marker is out of the DOM; a kept row's is not.
        if (row?.startNode!.parentNode === null) (row.endNode as ChildNode).remove();
      }
    }
    return result;
  }
}

/**
 * `repeat(items, keyFn, template)`, as lit-html's, without the marker a removed row leaves there.
 * lit-html commits the rows itself, out of reach of `render()`, so `template` must return what
 * `processValue` (`render.ts`) made of each row.
 */
export const repeat = /* @__PURE__ */ directive(Repeat) as typeof litRepeat;
