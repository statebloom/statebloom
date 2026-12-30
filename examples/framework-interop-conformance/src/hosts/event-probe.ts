// Shared recording machinery for the name-shape probes. Every host's probe records the same way,
// so a difference in the matrix is a difference in the framework rather than in how the probes
// were written.
import type { EventNameDetail } from '../fixture/event-name-fixture.js';
import type { EventProbeMountOptions } from '../spec/types.js';

/** What one probe accumulates: the declared names its single listener received, in order. */
export type ProbeRecord = { received: string[] };

export function createProbeRecord(): ProbeRecord {
  return { received: [] };
}

/**
 * Records one delivered event, reading the name out of the event itself rather than out of the emit
 * call that was in flight.
 *
 * `event.type` is the authority, and when the event carries a `{ name }` detail, that name is
 * checked against it: the detail is written by the synthetic fixture's own emitter from the same
 * argument it dispatches, so a mismatch there means the two disagree about what was sent, an
 * instrument fault that must fail loudly rather than produce a wrong matrix cell
 * (an instrument is measured, not assumed). A real primitive's own `CustomEvent` (such as
 * `DialogElement`'s `dialog-close`, dispatched with no `detail` at all) carries no such echo, so
 * there is nothing to disagree and the check is skipped rather than treating "no detail" as a
 * fault.
 */
export function recordDelivery(record: ProbeRecord, binding: string, event: Event): void {
  const detail: unknown = (event as CustomEvent<EventNameDetail>).detail;
  if (typeof detail === 'object' && detail !== null && 'name' in detail) {
    const declaredName = detail.name;
    if (declaredName !== event.type) {
      throw new Error(
        `event-probe: \`${binding}\` received type "${event.type}" carrying detail.name ` +
          `"${String(declaredName)}" — the fixture's dispatch and its detail disagree`
      );
    }
  }
  record.received.push(event.type);
}

/**
 * The single listener a probe binds, typed as `(event: Event) => void` rather than as anything
 * host-specific: every host hands a DOM `Event` to a custom-event listener, which is why one
 * specification can drive them.
 */
export function listenerFor(
  record: ProbeRecord,
  options: EventProbeMountOptions
): (event: Event) => void {
  return (event: Event) => {
    recordDelivery(record, options.form.binding, event);
  };
}

/** The reader every probe hands back, so `received()` behaves identically across hosts, including
 * for a binding the host silently dropped, which reads as an empty list rather than as `undefined`
 * a caller might mistake for "no deliveries". */
export function readerFor(record: ProbeRecord): () => readonly string[] {
  return (): readonly string[] => record.received;
}
