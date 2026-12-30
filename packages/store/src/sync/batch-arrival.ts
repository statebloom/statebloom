// When a sync batch reached the worker, in the order of the writes the server confirmed. A batch waits in its
// lane behind the one before it, and the server can confirm a create meanwhile. A snapshot in the waiting
// batch was taken without that create, so what it may collect is judged by its arrival, not by its turn.
import type { RowChange } from './sync-source.js';

let moment = 0;
/** A moment after every one before it. */
export const nextMoment = (): number => (moment += 1);

const arrivals = new WeakMap<ReadonlyArray<RowChange>, number>();

/** `runStoreCore` calls it with the changes of each `sync` request, before the request waits. */
export function noteArrival(changes: ReadonlyArray<RowChange>): void {
  arrivals.set(changes, nextMoment());
}

/** When `changes` arrived. A batch that no `runStoreCore` queued arrives as it is applied. */
export function arrivalOf(changes: ReadonlyArray<RowChange>): number {
  return arrivals.get(changes) ?? nextMoment();
}
