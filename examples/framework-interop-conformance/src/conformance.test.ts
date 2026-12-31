// @vitest-environment happy-dom
// The happy-dom leg of the conformance matrix: the shared specification, every case, against
// every host. This file contains no assertions of its own; it is a driver, so the contract lives
// in exactly one place (`src/spec/conformance-spec.ts`) and cannot drift between the two legs.
//
// What this leg proves and what it does not: happy-dom models DOM shape, node identity, attributes,
// properties and callback invocation faithfully enough for sixteen of the eighteen cases. The other
// two (scenario 3, because happy-dom's upgrade departs from the specification in timing and order,
// and the real-Enter accessibility case, because it has no OS-level key input) are marked
// `requires: 'real-browser'` and run only in the real-browser leg
// (`pnpm check:framework-interop-conformance`) rather than approximated here.
// ADR-0017's "what happy-dom cannot prove" section is the governing rule.
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { CONFORMANCE_CASES } from './spec/conformance-spec.js';
import { createAdapters } from './spec/adapters.js';
import { createRecordingEnvironment } from './spec/environment.js';
import { runCase } from './spec/runner.js';
import type { RecordingEnvironment } from './spec/environment.js';

// React's `act` refuses to run without this, and `act` is what keeps React's own state updates from
// being reported as console errors that scenario 9 would then attribute to StateBloom.
Reflect.set(globalThis, 'IS_REACT_ACT_ENVIRONMENT', true);

// `createAdapters()` includes the Lit and Preact hosts, so every case below runs under
// both; the suite fails if either is missing from the roster.
const adapters = createAdapters();

it('the roster runs the shared cases under a Lit host and a Preact host', () => {
  const names = adapters.map((adapter) => adapter.name);
  expect(names).toContain('lit');
  expect(names).toContain('preact');
});

describe.each(adapters.map((adapter) => [adapter.name, adapter] as const))(
  'StateBloom ⇄ %s ownership conformance',
  (_name, adapter) => {
    let environment: RecordingEnvironment;

    beforeEach(() => {
      environment = createRecordingEnvironment({ realBrowser: false });
    });

    afterEach(() => {
      environment.dispose();
      document.body.replaceChildren();
    });

    for (const conformanceCase of CONFORMANCE_CASES) {
      if (conformanceCase.requires === 'real-browser') continue;
      const title = `scenario ${conformanceCase.scenario}: ${conformanceCase.title}`;

      it(title, async () => {
        // Through the shared runner, not a local re-implementation: it applies scenario 9's
        // console requirement to every case, and a second copy here would be a second definition
        // of what counts as a pass, which this package's one-specification shape exists to
        // prevent.
        const outcome = await runCase(conformanceCase, adapter, environment);
        if (!outcome.pass) throw new Error(`${outcome.id}: ${outcome.detail}`);
      });
    }
  }
);
