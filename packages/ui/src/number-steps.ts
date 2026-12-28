// Steps between numbers without the noise of binary fractions, shared by `slider.ts` and
// `number-input.ts`. No DOM.

/** How many decimals `n` is written with. */
const decimalPlaces = (n: number): number => {
  const [mantissa = '', exponent = '0'] = String(n).split('e');
  const fraction = mantissa.split('.')[1]?.length ?? 0;
  return Math.max(0, fraction - Number(exponent));
};

/** Round a sum of `operands` to the finest precision any of them carries: 0.2 + 0.1 gives `0.3`
 * where the sum is `0.30000000000000004`. It does not snap to a grid, so off-grid values keep their offset. */
export const denoise = (raw: number, ...operands: readonly number[]): number => {
  const places = Math.min(100, Math.max(...operands.map(decimalPlaces)));
  return Number(raw.toFixed(places));
};

/** The step of Page Up and Page Down where the author sets none: ten steps, on the tenth one. */
export const defaultLargeStep = (step: number): number => denoise(step * 10, step);

/** The limits of a number. The steps are counted from `min`, or from 0 without one, as in HTML. */
export interface NumberLimits {
  readonly max?: number | undefined;
  readonly min?: number | undefined;
  readonly step?: number | undefined;
}

/** The numbers on the steps from `base` that are next to `value`: twice itself when it is on one. */
export function stepsAround(
  value: number,
  base: number,
  step: number
): readonly [below: number, above: number] {
  const nearest = Math.round((value - base) / step);
  const at = (count: number): number => denoise(base + count * step, base, step);
  const found = at(nearest);
  if (found === value) return [value, value];
  return found < value ? [found, at(nearest + 1)] : [at(nearest - 1), found];
}

/**
 * Where a step of `by` leads from `value`, inside the limits, or `null` when it leads nowhere. An empty
 * field starts from 0. With a `step` the result is on one, so a number between two goes to the next.
 */
export function stepFrom(
  value: number | null,
  by: number,
  { max = Infinity, min = -Infinity, step }: NumberLimits
): number | null {
  const start = value ?? 0;
  const base = Number.isFinite(min) ? min : 0;
  const last = step !== undefined && Number.isFinite(max) ? stepsAround(max, base, step)[0] : max;
  let next = denoise(start + by, start, by);
  if (step !== undefined) next = stepsAround(next, base, step)[by > 0 ? 0 : 1];
  next = Math.max(min, Math.min(last, next));
  if (value === null) return next;
  return (by > 0 ? next > value : next < value) ? next : null;
}
