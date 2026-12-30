// Dev-only diagnostic: a StateBloom signal converted to a string.
//
// The failure it names. A signal is a callable cell: `count()` reads it. Writing `${count}` in an
// html`` template interpolates the function object itself, which lit-html renders as its source
// text, and TypeScript reports nothing. Developers coming from React/Vue/Svelte make this mistake by
// habit. The monorepo catches it statically, but that check needs the classic TypeScript compiler
// API and is not shipped to adopters, so this is the runtime check that reaches every adopter with no
// new dependency.
//
// Mechanism. lit-html converts a value with `String()` in exactly the buggy positions (a text
// child, `<p>${count}</p>`, and an attribute, `class=${count}` or `class="a ${count}"`) and never
// in the legitimate ones (property `.prop=${count}`, event `@click=${fn}`, boolean `?hidden=${count}`).
// In development, each signal-shaped accessor gets its own non-enumerable `toString` that throws a
// named error, so the throw fires on precisely the buggy positions with no template parsing. It
// happens while the conversion is evaluated, before lit records the committed value, so the next
// render recovers.
//
// Dev-only and absent from production. `signals.ts` reaches this module only inside a bare
// `process.env.NODE_ENV !== 'production'` branch, so a production bundle folds the call away and
// `"sideEffects": false` drops the module. Production cost: one `!== undefined` check per signal
// creation. `bare-signal-read-check.prod-bundle.node.test.ts` asserts the absence against a real
// bundler. Nothing here is exported from any package entry point: no public surface.

import { BARE_SIGNAL_READ } from './diagnostic-registry.js';
import { emitDiagnostic } from './diagnostics.js';

/** Dev-only. Not exported from any package entry point. */
class BareSignalReadError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'BareSignalReadError';
  }
}

export function bareSignalReadMessage(name: string | undefined): string {
  const subject = name === undefined ? 'A StateBloom signal' : `The StateBloom signal "${name}"`;
  return (
    `${subject} was converted to a string — usually \`\${count}\` in an html\`\` template or a ` +
    `string where \`\${count()}\` was meant. Call the signal to read its value. See: ${BARE_SIGNAL_READ.url}.`
  );
}

/** Returns the installer signals.ts calls on each accessor in development builds. `nameOf` is
 *  signals.ts's `getNodeName`, injected to avoid an import cycle. `nameHandle` is the accessor
 *  whose debug name to report (for `readonly(sig)`, the underlying `sig`). */
export function createBareSignalReadGuard(
  nameOf: (handle: object) => string | undefined
): (accessor: object, nameHandle: object) => void {
  return (accessor, nameHandle) => {
    Object.defineProperty(accessor, 'toString', {
      configurable: true,
      enumerable: false,
      writable: true,
      value: () => {
        const nodeName = nameOf(nameHandle);
        // The throw is the user-visible report; the no-op sink keeps the console quiet.
        const event = emitDiagnostic(
          {
            code: BARE_SIGNAL_READ.code,
            message: bareSignalReadMessage(nodeName),
            ...(nodeName === undefined ? {} : { nodeName }),
            severity: 'error',
          },
          () => {}
        );
        throw new BareSignalReadError(event.message);
      },
    });
  };
}
