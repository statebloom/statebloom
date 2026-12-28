// The one internal channel every StateBloom dev check reports through (shape borrowed from Solid
// 2.0's `emitDiagnostic`/`capture`). A check calls `emitDiagnostic`; this module builds the
// structured event, hands it to active `capture()`s, and is the only place a check writes to the
// console, so the structured record and the console output always agree.
//
// Not exported from any package entry point: no public surface. The codes are a public
// contract nonetheless: each is registered in `diagnostic-registry.ts` and documented on the
// diagnostics page, and never renumbered. Dev checks reach this module only through their own
// `process.env.NODE_ENV !== 'production'` branches, so a production bundle drops them and the
// capture machinery (`capture` below). The one caller that runs in production is the
// `define-view-attributes.ts` malformed-attribute fallback, so `emitDiagnostic` itself stays in the
// production root bundle on that path alone.

export type DiagnosticSeverity = 'error' | 'warn';

export interface DiagnosticEvent {
  /** Stable code of the check (`SB201`), registered in `diagnostic-registry.ts`. */
  readonly code: string;
  /** Text as printed: `[CODE] ` followed by the check's message. */
  readonly message: string;
  /** The element tag, view name or signal debug name the finding is about, when there is one. */
  readonly nodeName?: string;
  readonly sequence: number;
  readonly severity: DiagnosticSeverity;
}

export interface DiagnosticInput {
  readonly code: string;
  readonly message: string;
  readonly nodeName?: string;
  readonly severity: DiagnosticSeverity;
}

/** Where the printed text goes. Default `console[severity]`; a check's injectable `warn` replaces it. */
export type DiagnosticSink = (message: string) => void;

const captures: DiagnosticEvent[][] = [];
let sequence = 0;

/** Builds the event, records it into every active capture, and prints it to `sink` (default: the
 * console, `console.error` for severity `error`, `console.warn` otherwise). */
export function emitDiagnostic(input: DiagnosticInput, sink?: DiagnosticSink): DiagnosticEvent {
  const event: DiagnosticEvent = {
    code: input.code,
    message: `[${input.code}] ${input.message}`,
    ...(input.nodeName === undefined ? {} : { nodeName: input.nodeName }),
    sequence: ++sequence,
    severity: input.severity,
  };
  for (const events of captures) events.push(event);
  if (sink !== undefined) sink(event.message);
  else if (event.severity === 'error') console.error(event.message);
  else console.warn(event.message);
  return event;
}

/** Test helper: records every event emitted until `stop()`. Needs no console spy. */
export function capture(): { readonly events: readonly DiagnosticEvent[]; stop(): void } {
  const events: DiagnosticEvent[] = [];
  captures.push(events);
  return {
    events,
    stop() {
      const index = captures.indexOf(events);
      if (index !== -1) captures.splice(index, 1);
    },
  };
}
