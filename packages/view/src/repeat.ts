// lit-html's `repeat()` with one correction: a removed row leaves no node behind. Shared by
// `keyedRepeat` (template-directives.ts) and the toast stack; a leaf module, so an entry that needs
// only this does not load the other directives.
//
// lit-html puts two comment markers around each row. Since 3.3.1, `removePart`
// (`directive-helpers.js`) clears what is between them and removes the first; nothing removes the
// second, a defect of lit-html. A list that lives long would grow by one comment per removed row,
// and each removal gets slower with the comments left before it: clearing 1,000 rows took over ten
// times as long. Deleting them after the update is too late for that, so this
// subclass gives each row's first marker a `remove` that takes the previous row's second marker with
// it, while lit-html is still removing rows. It uses only lit-html's documented API
// (`getDirectiveClass`, `getCommittedValue`, `ChildPart.startNode`/`endNode`), and is harmless where
// lit-html removes the marker itself.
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

/** A row's first marker, once `Repeat` has seen the row. */
type FirstMarker = ChildNode & { rowEnd?: ChildNode };

/** The second marker of the row removed last, still to be removed. */
let orphan: ChildNode | undefined;

function removeOrphan(): void {
  orphan?.remove();
  orphan = undefined;
}

// Never the marker of the row being removed: lit-html may still be walking up to that one.
function removeFirstMarker(this: FirstMarker): void {
  removeOrphan();
  // Only the marker follows once the row's content is gone.
  if (this.nextSibling === this.rowEnd) orphan = this.rowEnd;
  Reflect.apply(Object.getPrototypeOf(this).remove, this, []);
}

class Repeat extends LitRepeat {
  /** Read by `render()`: the caller passed each row through `processValue`, so it is not walked again. */
  static readonly rowsWalked = true;

  override update<T>(
    part: ChildPart,
    args: [Iterable<T>, KeyFn<T> | ItemTemplate<T>, ItemTemplate<T>]
  ) {
    const [items] = args;
    // lit-html clears an emptied list as a whole, markers included.
    if (Array.isArray(items) && items.length === 0) return [];
    // The rows of the last render, which are the ones this update can remove. lit-html creates a
    // new row after `update` returns, so each is seen here before its first chance to go.
    const rows = getCommittedValue(part);
    if (Array.isArray(rows)) {
      for (const row of rows as ChildPart[]) {
        const first = row.startNode as FirstMarker;
        if (first.rowEnd === undefined) {
          first.rowEnd = row.endNode as ChildNode;
          first.remove = removeFirstMarker;
        }
      }
    }
    const result = super.update(part, args);
    removeOrphan();
    return result;
  }
}

/**
 * `repeat(items, keyFn, template)`, as lit-html's, without the marker a removed row leaves there.
 * lit-html commits the rows itself, out of reach of `render()`, so `template` must return what
 * `processValue` (`render.ts`) made of each row.
 */
export const repeat = /* @__PURE__ */ directive(Repeat) as typeof litRepeat;
