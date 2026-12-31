// How the package tells the functions an application subscribed.

/**
 * Calls each of `listeners`. One that another has unsubscribed meanwhile is not called any more, and what one
 * throws is reported, and stops nothing else.
 */
export function tell<Args extends unknown[]>(
  listeners: ReadonlySet<(...args: Args) => void>,
  ...args: Args
): void {
  // oxlint-disable-next-line unicorn/no-useless-spread -- snapshot: one that is added meanwhile is not called
  for (const listener of [...listeners]) {
    if (!listeners.has(listener)) continue;
    try {
      listener(...args);
    } catch (error) {
      console.error('[store] a listener failed:', error);
    }
  }
}
