// The `placement` of the elements that take floating-ui's: one reading of the attribute and the
// property.
import type { Placement } from '../anchor-controller.js';
import { choiceValue } from '../invalid-value.js';

const PLACEMENTS: readonly Placement[] = ['top', 'right', 'bottom', 'left'].flatMap(
  (side) => [side, `${side}-start`, `${side}-end`] as Placement[]
);

/** The `placement` of `host`: `value` when it is one, else `fallback`, which is also what `null` and
 * `undefined`, no value, give. */
export function parsePlacement(host: Element, value: unknown, fallback: Placement): Placement {
  return choiceValue(host, 'placement', value, PLACEMENTS, fallback);
}
