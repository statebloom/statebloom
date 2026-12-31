// What the options of the store refuse of a number. A mistake in one shows at once where it is given:
// taken as it is, a timer of `Infinity` runs without a pause, and a limit of `NaN` is never reached.

/** The longest delay a timer keeps, in ms. The platform holds it in 32 bits, and runs a longer one at once. */
export const MAX_TIMER_MS = 2 ** 31 - 1;

/** Throws unless `ms` is a time the option `name` can give a timer. */
export function checkTimer(name: string, ms: number): void {
  if (!(ms > 0 && ms <= MAX_TIMER_MS)) throw new RangeError(`[store] ${name} cannot be ${ms}`);
}

/** Throws unless `count` is a whole number of at least `min`, or `Infinity` for no limit. */
export function checkCount(name: string, count: number, min: number): void {
  // The remainder of `Infinity` is `NaN`.
  if (!(count >= min) || count % 1) throw new RangeError(`[store] ${name} cannot be ${count}`);
}
