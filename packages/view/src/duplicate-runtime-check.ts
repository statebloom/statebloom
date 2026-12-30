// Dev-only diagnostic: a second copy of `@statebloom/view` on one page.
//
// The failure it names. The runtime is a singleton framework: the signal graph (`signals.ts`), the
// icon registry (`icon.ts`), the tag prefix and the latency-budget mode are module-level state. When
// a package-manager resolution split installs two copies (an app on runtime 0.1.1 beside a nested
// 0.1.0 under `@statebloom/ui`), a signal created by one copy is read, untracked, inside an effect
// owned by the other: the element renders once and never updates, with no error.
//
// Mechanism. Each copy appends its version to a list under a `Symbol.for` key on `globalThis`
// (shared
// across copies by definition). The copy that finds a list already holding another entry warns once,
// naming both versions. A third copy stays silent: the first warning already told the reader.
//
// Dev-only, and verified absent from production. `index.ts` calls
// `noteRuntimeCopy` only inside a bare `process.env.NODE_ENV !== 'production'` branch, so a
// production bundle folds the call away and `"sideEffects": false` drops this module
// (`duplicate-runtime-check.prod-bundle.node.test.ts`). Not exported from any package entry point.
// Doc anchor: the public docs site's diagnostics page, "#duplicate-runtime-copies".

import { DUPLICATE_RUNTIME_COPIES } from './diagnostic-registry.js';
import { emitDiagnostic } from './diagnostics.js';

/** Keep in step with `package.json`'s `version` (`duplicate-runtime-check.node.test.ts` fails otherwise). */
export const RUNTIME_VERSION = '0.1.0';

const COPIES_KEY = Symbol.for('statebloom.runtime.copies');

type CopyLedger = { [COPIES_KEY]?: string[] };

/** The duplicate-runtime warning text, naming both loaded versions and linking the docs anchor. */
export function duplicateRuntimeMessage(first: string, second: string): string {
  return (
    `Two copies of @statebloom/view are loaded on this page (${first} and ${second}). Each copy ` +
    `has its own signal graph, icon registry and latency-budget mode, so a signal from one copy is ` +
    `not tracked by an effect from the other. Install a single copy: declare @statebloom/view ` +
    `once in your app and let @statebloom/ui, router and devtools use it as a peer. See: ${DUPLICATE_RUNTIME_COPIES.url}.`
  );
}

/** Records this copy in `ledger` (`globalThis` in production use) and warns when another copy was
 * already recorded. Returns the warning text, or `undefined` when none was emitted. */
export function recordRuntimeCopy(
  version: string,
  ledger: object,
  warn?: (message: string) => void
): string | undefined {
  const target = ledger as CopyLedger;
  const copies = (target[COPIES_KEY] ??= []);
  copies.push(version);
  if (copies.length !== 2) return undefined;
  const message = duplicateRuntimeMessage(copies[0] as string, version);
  return emitDiagnostic({ code: DUPLICATE_RUNTIME_COPIES.code, message, severity: 'warn' }, warn)
    .message;
}

let noted = false;

/** Called once per copy by the entry modules (a copy loaded through both `.` and `./view` is still
 * one copy, so a module-level flag keeps it from counting itself as a duplicate). */
export function noteRuntimeCopy(): void {
  if (noted) return;
  noted = true;
  recordRuntimeCopy(RUNTIME_VERSION, globalThis);
}
