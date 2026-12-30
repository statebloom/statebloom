// @vitest-environment happy-dom
//
// The devtools elements are registered and created at call time under the same `tag()` value. An app
// that statically imports the package and then calls `configureTagPrefix()` at bootstrap (the order
// ES module evaluation guarantees for a top-level import) must get registered tags; an import-time
// registration would mount plain `HTMLElement`s under the new prefix, and the devtools would
// silently do nothing.
//
// Runs in its own worker (`FRESH_REGISTRY_FILES` in `vitest.config.ts`): it asserts what the
// `customElements` registry does not hold, and a registry cannot un-define a tag, so any file that
// defined these constructors under `sb-` in the same worker would fail it.
import { configureTagPrefix } from '@statebloom/view';
import { afterEach, describe, expect, it } from 'vitest';
import { InspectorElement } from './inspector.js';
import { installStatebloomDevtools } from './install.js';
import { resetRuntimeProfilers } from './install.test.support.js';
import { RenderHudElement } from './render-hud.js';
import { TimeTravelPanelElement } from './time-travel-panel.js';

afterEach(() => {
  configureTagPrefix('sb');
  document.body.replaceChildren();
  resetRuntimeProfilers();
});

describe('installStatebloomDevtools after configureTagPrefix', () => {
  it('mounts registered inspector, render-HUD and time-travel elements', () => {
    configureTagPrefix('acme'); // app bootstrap, after the static imports above have evaluated
    const target = document.createElement('div');
    document.body.append(target);
    const teardown = installStatebloomDevtools({ target, tools: { timeTravel: true } });
    const [inspector, hud, panel] = Array.from(target.children);
    const result = {
      inspectorTag: inspector?.localName,
      inspectorUpgraded: inspector?.constructor === InspectorElement,
      hudUpgraded: hud?.constructor === RenderHudElement,
      panelUpgraded: panel?.constructor === TimeTravelPanelElement,
    };
    teardown();
    expect(result).toEqual({
      inspectorTag: 'acme-inspector',
      inspectorUpgraded: true,
      hudUpgraded: true,
      panelUpgraded: true,
    });
  });

  it('importing the package registers nothing under the default prefix', () => {
    expect(customElements.get('sb-inspector')).toBeUndefined();
    expect(customElements.get('sb-render-hud')).toBeUndefined();
    expect(customElements.get('sb-time-travel-panel')).toBeUndefined();
  });
});
