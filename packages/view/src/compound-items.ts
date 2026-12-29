// What the compound groups (`accordion.ts`, `radio-group.ts`, `toggle-group.ts`, `overlays/select.ts`) ask of their
// registered parts and of their list of chosen values. Each group keeps its own keyboard table; the step
// from one part to the next is in `enabled-neighbor.ts`.
import { isInsideEditableControl } from './editable-control.js';

interface Part {
  readonly element: Element;
}

/** `parts` as they stand in the document, in whatever order they registered. */
export function inDocumentOrder<P extends Part>(parts: Iterable<P>): P[] {
  return [...parts].sort((a, b) =>
    // DOCUMENT_POSITION_FOLLOWING is set when `b` follows `a` in the document → `a` sorts first.
    (a.element.compareDocumentPosition(b.element) & Node.DOCUMENT_POSITION_FOLLOWING) !== 0 ? -1 : 1
  );
}

/** The part whose element is or contains `node`, such as an icon or a label span in it. `undefined` when
 * `node` is in none of them or no node at all (`document.activeElement` is `null` before any focus), and for an
 * editable control nested in a part, which owns its keys. */
export function itemContaining<P extends Part>(
  parts: Iterable<P>,
  node: EventTarget | null
): P | undefined {
  const target = node as Node | null;
  if (target === null || typeof target.nodeType !== 'number') return undefined;
  for (const part of parts) {
    if (part.element.contains(target)) {
      return isInsideEditableControl(target, part.element) ? undefined : part;
    }
  }
  return undefined;
}

/** The values in a `value` attribute: with `multiple` a comma-separated list, trimmed and without empty
 * entries, otherwise the whole attribute as one value. */
export function parseValueList(raw: string, multiple: boolean): readonly string[] {
  if (!multiple) return [raw];
  return raw
    .split(',')
    .map((value) => value.trim())
    .filter((value) => value !== '');
}

/** `values` with `value` added, or removed when it is there. Without `multiple` at most `value` is left. */
export function toggleInList(
  values: readonly string[],
  value: string,
  multiple: boolean
): readonly string[] {
  const rest = multiple ? values.filter((other) => other !== value) : [];
  return values.includes(value) ? rest : [...rest, value];
}
