// The `placement` of the elements that take floating-ui's: one reading of the attribute and the
// property.
import type { Placement } from '../anchor-controller.js';

const PLACEMENT = /^(?:top|right|bottom|left)(?:-(?:start|end))?$/;

/** `value` when it is a placement, else `fallback`: what an absent or invalid attribute gives. */
export function parsePlacement(value: unknown, fallback: Placement): Placement {
  return typeof value === 'string' && PLACEMENT.test(value) ? (value as Placement) : fallback;
}
