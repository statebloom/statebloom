// Native-upgrade conformance fixture component. Hand-authored plain ESM, not TypeScript: this file
// is a browser test fixture served as-is by scripts/check-native-upgrade-conformance.mjs's static
// server, never built via `tsc`, and is not part of `packages/view/src`'s published surface.
//
// Exercises both `defineView` input channels and profile 2 content projection (ADR-0017) in one
// component, so the fixture page can drive all nine required scenarios against a single element:
//   - `label` (a `props` entry): pre-upgrade primitive replay.
//   - `onSave` (a `properties` entry): pre-upgrade rich-property replay, invoked from a rendered
//     button so the replay is proven through real user interaction, not just read back.
//   - `content`: one-time capture-and-relocation of the parser-created children.
//   - a `host.addDisposer` registration: proves disconnect cleanup runs, and runs once.
//
// It also exports the two halves of a compound family, RadioGroup, registered separately so the
// page can define the part's tag before the Root's (scenario 10).
// @ts-expect-error The conformance server puts the built package at this address.
import { RadioElement, RadioGroupElement } from '/runtime-dist/radio-group.js';
// @ts-expect-error As above.
import { defineView, html } from '/runtime-dist/index.js';

export const FIXTURE_TAG = 'sb-upgrade-fixture';

export const LATE_ROOT_TAG = 'sb-late-radio-group';
export const LATE_PART_TAG = 'sb-late-radio';

export function defineLateRootPart() {
  globalThis.customElements.define(LATE_PART_TAG, RadioElement);
}

export function defineLateRoot() {
  globalThis.customElements.define(LATE_ROOT_TAG, RadioGroupElement);
}

export function defineUpgradeFixture() {
  defineView({
    tag: FIXTURE_TAG,
    props: { label: 'default-label' },
    properties: { onSave: undefined },
    state: (_inputs, host) => {
      host.addDisposer(() => {
        // `globalThis`, not `window`: this file is served straight to the browser (never run
        // under Node), but oxlint still parses it, and `window` is not in its default global list.
        globalThis.__conformance.disposeCount = (globalThis.__conformance.disposeCount ?? 0) + 1;
      });
      return {};
    },
    template: (_state, { label, onSave, content }) => html`
      <div class="wrapper">
        <p class="label">${label()}</p>
        <div class="projected">${content}</div>
        <button
          class="save-btn"
          @click=${() => {
            const callback = onSave();
            if (typeof callback === 'function') callback();
          }}
        >
          Save
        </button>
      </div>
    `,
  });
}
