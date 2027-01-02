// An option written on the tag of a compound element that holds the author's own native control, where
// it has no effect (ADR-0041 §4). Absent from production: the one way to `report` is `authoredTagCheck`.
import { OPTION_OF_AUTHORED_CONTROL } from './diagnostic-registry.js';
import { emitDiagnostic } from './diagnostics.js';

/** Warn once per connect for the attributes of `names` that the tag has. */
function report(host: Element, control: Element, names: readonly string[]): void {
  const onTag = names.filter((name) => host.hasAttribute(name));
  if (onTag.length === 0) return;
  emitDiagnostic({
    code: OPTION_OF_AUTHORED_CONTROL.code,
    message:
      `<${host.localName}> has ${onTag.map((name) => `"${name}"`).join(', ')} set on the tag, which has ` +
      `no effect while it holds a <${control.localName}>. Set it on the <${control.localName}>. ` +
      `See: ${OPTION_OF_AUTHORED_CONTROL.url}.`,
    nodeName: host.localName,
    severity: 'warn',
  });
}

// As in `name-check-gate.ts`: only the bare expression folds in a production bundle.
let check: typeof report | undefined;
try {
  if (process.env.NODE_ENV !== 'production') check = report;
} catch (error) {
  if (typeof process !== 'undefined' || (error as Error | null)?.name !== 'ReferenceError') {
    throw error;
  }
  check = report;
}

/** Report options written on the tag; `undefined` in a production build. */
export const authoredTagCheck = check;
