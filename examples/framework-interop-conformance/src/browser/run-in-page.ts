// The real-browser leg's in-page driver.
//
// Runs the same specification as `src/conformance.test.ts`, in a real engine, and records every
// outcome on `window.__conformance` for `scripts/check-framework-interop-conformance.mjs` to read
// back. Two cases exist only for this leg and are the reason it exists:
//   - scenario 3, because happy-dom implements no custom-element upgrade (measured: `define()` does
//     not upgrade an existing element and `customElements.upgrade()` is a no-op there);
//   - the real-Enter accessibility case, because a synthetic `KeyboardEvent` does not drive a native
//     button's default activation identically across engines, so the keypress has to come from
//     outside the page. That is the handshake below.
// As an adopter's page has it. Without it the first component case that styles something logs SB415.
import '@statebloom/ui/styles.css';
import { COMPONENT_CASES } from '../components/component-spec.js';
import { CONFORMANCE_CASES } from '../spec/conformance-spec.js';
import { defineInteropFixture, INTEROP_FIXTURE_TAG } from '../fixture/interop-fixture.js';
import { createAdapters } from '../spec/adapters.js';
import { createRecordingEnvironment } from '../spec/environment.js';
import { runCase } from '../spec/runner.js';
import type { CaseOutcome } from '../spec/runner.js';

interface ConformanceReport {
  adapters: Record<string, { propertyChannel: string; version: string }>;
  done: boolean;
  /** Bumped by the page when it needs the harness to press Enter on the focused element. */
  keyboardRequests: number;
  /** Called by the harness once it has pressed Enter. */
  releaseKeyboard(): void;
  results: Record<string, { detail: string | null; pass: boolean; skipped: boolean }>;
}

let releaseKeyboard: (() => void) | null = null;

const report: ConformanceReport = {
  adapters: {},
  done: false,
  keyboardRequests: 0,
  releaseKeyboard: () => {
    const release = releaseKeyboard;
    releaseKeyboard = null;
    release?.();
  },
  results: {},
};

Reflect.set(globalThis, '__conformance', report);
// React's `act` refuses to run without this. It is a test-environment flag, not a production one:
// this bundle is only ever loaded by the conformance harness.
Reflect.set(globalThis, 'IS_REACT_ACT_ENVIRONMENT', true);

function requestEnterKey(): Promise<void> {
  return new Promise<void>((resolve) => {
    releaseKeyboard = resolve;
    report.keyboardRequests += 1;
  });
}

/**
 * Render the fixture once, outside any case's console-capture window.
 *
 * Why this leg needs it and the happy-dom leg does not: `runner.ts` fails a case on any captured
 * `console.warn`, which is scenario 9's requirement applied to every case, so a framework warning
 * is attributed where it was raised. `vite.config.ts` builds this bundle in development mode on
 * purpose (a production build resolves React's `act` to `undefined`), so Lit emits its one-time
 * "Lit is in dev mode" banner on first render. That banner belongs to the page's build
 * configuration, not to whichever case happens to render first; without this warm-up it lands in
 * the first case (`plain-dom:scenario-1-primitive-attribute-backed-props`) in every engine.
 *
 * Warming it here rather than filtering the message in `runner.ts` keeps the "zero console output"
 * rule absolute: there is no allowlist to grow, and a second dev-mode banner from anywhere would
 * still fail the case that raised it. The happy-dom leg resolves Lit's production condition and
 * never emits the banner.
 */
async function warmFixtureRender(): Promise<void> {
  defineInteropFixture(INTEROP_FIXTURE_TAG);
  const container = document.createElement('div');
  document.body.append(container);
  container.append(document.createElement(INTEROP_FIXTURE_TAG));
  // The element must render, not merely connect: the banner comes from Lit's module
  // initialisation, which is reached on the first template commit. A synchronous teardown here
  // would remove the element before that, and the banner would still land in the first case.
  await new Promise((resolve) => setTimeout(resolve, 0));
  container.remove();
}

async function main(): Promise<void> {
  await warmFixtureRender();

  for (const adapter of createAdapters()) {
    report.adapters[adapter.name] = {
      propertyChannel: adapter.propertyChannel,
      version: adapter.version,
    };

    for (const conformanceCase of [...CONFORMANCE_CASES, ...COMPONENT_CASES]) {
      const environment = createRecordingEnvironment({
        pressEnter: requestEnterKey,
        realBrowser: true,
      });
      let outcome: CaseOutcome;
      try {
        outcome = await runCase(conformanceCase, adapter, environment);
      } finally {
        environment.dispose();
        document.body.replaceChildren();
      }
      report.results[outcome.id] = {
        detail: outcome.detail,
        pass: outcome.pass,
        skipped: outcome.skipped,
      };
    }
  }
  report.done = true;
}

main().catch((error: unknown) => {
  report.results['harness:crashed'] = {
    detail: error instanceof Error ? `${error.name}: ${error.message}` : String(error),
    pass: false,
    skipped: false,
  };
  report.done = true;
});
