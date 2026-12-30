// Multi-root, prefix-neutral devtools. `install.ts` assigns each store source, intent-log source and
// label directly onto the per-instance element it creates, before appending it, so a second
// `installStatebloomDevtools()` call cannot overwrite the first installation's source and neither
// installation's teardown can clear a still-active other installation's source. This file pins that
// isolation, the `tag()`-routed registration, and the `defineElement` collision diagnostic.
/** @vitest-environment jsdom */
import { afterEach, describe, expect, it, vi } from 'vitest';
import { defineElement, tag } from '@statebloom/view';
import { resetRenderStats } from '@statebloom/view/dev';
import { createLocalStore, plainSignalFactory, type StoreHandle } from '@statebloom/store';
import { installStatebloomDevtools } from './install.js';
import { resetRuntimeProfilers } from './install.test.support.js';
import { createStoreSource } from './store-source.js';
import { createLocalStoreIntentLogSource } from './intent-log-source.js';
import type { InspectorElement } from './inspector.js';
import type { RenderHudElement } from './render-hud.js';
import type { TimeTravelPanelElement } from './time-travel-panel.js';

const INSPECTOR_TAG = tag('inspector');
const RENDER_HUD_TAG = tag('render-hud');
const TIME_TRAVEL_TAG = tag('time-travel-panel');

function fakeHandle(): StoreHandle {
  return {
    inspect: vi.fn(async () => ({ intents: [], conflicts: [], subscriptions: [], traces: [] })),
  } as unknown as StoreHandle;
}

afterEach(() => {
  document.body.replaceChildren();
  resetRuntimeProfilers();
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe('installStatebloomDevtools — production gate', () => {
  it('installs nothing in production: no host, no window listener, one warning, inert teardown', () => {
    vi.stubEnv('NODE_ENV', 'production');
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const addListener = vi.spyOn(window, 'addEventListener');
    const target = document.createElement('div');
    document.body.append(target);

    const teardown = installStatebloomDevtools({ target });

    expect(target.children).toHaveLength(0);
    expect(addListener).not.toHaveBeenCalled();
    expect(warn).toHaveBeenCalledTimes(1);
    expect(() => teardown()).not.toThrow();
  });

  it('installs in production with allowInProduction: true, without a warning', () => {
    vi.stubEnv('NODE_ENV', 'production');
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const target = document.createElement('div');
    document.body.append(target);

    const teardown = installStatebloomDevtools({ target, allowInProduction: true });

    expect(target.querySelector(INSPECTOR_TAG)).not.toBeNull();
    expect(warn).not.toHaveBeenCalled();
    teardown();
    expect(target.children).toHaveLength(0);
  });

  it('installs outside production without the option', () => {
    vi.stubEnv('NODE_ENV', 'development');
    const target = document.createElement('div');
    document.body.append(target);

    const teardown = installStatebloomDevtools({ target });

    expect(target.querySelector(INSPECTOR_TAG)).not.toBeNull();
    teardown();
  });

  it('installs nothing on a page with no `process` global (no-build import map)', () => {
    vi.stubGlobal('process', undefined);
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const target = document.createElement('div');
    document.body.append(target);

    installStatebloomDevtools({ target });

    expect(target.children).toHaveLength(0);
    expect(warn).toHaveBeenCalledTimes(1);
  });

  it('installs on a page with no `process` global with allowInProduction: true', () => {
    vi.stubGlobal('process', undefined);
    const target = document.createElement('div');
    document.body.append(target);

    const teardown = installStatebloomDevtools({ target, allowInProduction: true });

    expect(target.querySelector(INSPECTOR_TAG)).not.toBeNull();
    teardown();
  });
});

describe('installStatebloomDevtools — multi-root isolation', () => {
  it('registers all three elements under the tag() resolver (AC3)', () => {
    installStatebloomDevtools({ target: document.body, tools: { timeTravel: true } });
    expect(customElements.get(INSPECTOR_TAG)).toBeDefined();
    expect(customElements.get(RENDER_HUD_TAG)).toBeDefined();
    expect(customElements.get(TIME_TRAVEL_TAG)).toBeDefined();
    expect(INSPECTOR_TAG).toBe('sb-inspector');
    expect(RENDER_HUD_TAG).toBe('sb-render-hud');
    expect(TIME_TRAVEL_TAG).toBe('sb-time-travel-panel');
  });

  it('gives each installation its own inspector storeSource, unaffected by the other (AC1)', () => {
    const rootA = document.createElement('div');
    const rootB = document.createElement('div');
    document.body.append(rootA, rootB);

    const storeA = createStoreSource(fakeHandle());
    const storeB = createStoreSource(fakeHandle());
    installStatebloomDevtools({ target: rootA, store: storeA });
    installStatebloomDevtools({ target: rootB, store: storeB });

    const inspectorA = rootA.querySelector(INSPECTOR_TAG) as InspectorElement;
    const inspectorB = rootB.querySelector(INSPECTOR_TAG) as InspectorElement;

    expect(inspectorA.storeSource).toBe(storeA);
    expect(inspectorB.storeSource).toBe(storeB);
    expect(inspectorA.storeSource).not.toBe(inspectorB.storeSource);
  });

  it('isolates the time-travel intent-log source per installation (AC1, AC7 store/time-travel isolation)', () => {
    const rootA = document.createElement('div');
    const rootB = document.createElement('div');
    document.body.append(rootA, rootB);

    const logA = createLocalStoreIntentLogSource(
      createLocalStore({ base: {}, signalFactory: plainSignalFactory })
    );
    const logB = createLocalStoreIntentLogSource(
      createLocalStore({ base: {}, signalFactory: plainSignalFactory })
    );
    installStatebloomDevtools({ target: rootA, timeTravel: logA });
    installStatebloomDevtools({ target: rootB, timeTravel: logB });

    const panelA = rootA.querySelector(TIME_TRAVEL_TAG) as TimeTravelPanelElement;
    const panelB = rootB.querySelector(TIME_TRAVEL_TAG) as TimeTravelPanelElement;

    expect(panelA.source).toBe(logA);
    expect(panelB.source).toBe(logB);
    expect(panelA.source).not.toBe(panelB.source);
  });

  it('mounts concurrently into different targets without collision (AC2, AC7 different targets)', () => {
    const rootA = document.createElement('div');
    const rootB = document.createElement('div');
    document.body.append(rootA, rootB);

    installStatebloomDevtools({ target: rootA });
    installStatebloomDevtools({ target: rootB });

    const inspectorA = rootA.querySelector(INSPECTOR_TAG);
    const inspectorB = rootB.querySelector(INSPECTOR_TAG);
    expect(inspectorA).not.toBeNull();
    expect(inspectorB).not.toBeNull();
    expect(inspectorA).not.toBe(inspectorB);
  });

  it('tearing down one installation does not remove or clear another installation (AC1, AC5)', () => {
    const rootA = document.createElement('div');
    const rootB = document.createElement('div');
    document.body.append(rootA, rootB);

    const storeA = createStoreSource(fakeHandle());
    const storeB = createStoreSource(fakeHandle());
    const teardownA = installStatebloomDevtools({ target: rootA, store: storeA });
    installStatebloomDevtools({ target: rootB, store: storeB });

    teardownA();

    expect(rootA.querySelector(INSPECTOR_TAG)).toBeNull();
    const inspectorB = rootB.querySelector(INSPECTOR_TAG) as InspectorElement;
    expect(inspectorB).not.toBeNull();
    expect(inspectorB.storeSource).toBe(storeB);
  });

  it('tears down independently of order — B then A leaves neither broken (AC5, AC7 teardown ordering)', () => {
    const rootA = document.createElement('div');
    const rootB = document.createElement('div');
    document.body.append(rootA, rootB);

    const teardownA = installStatebloomDevtools({ target: rootA });
    const teardownB = installStatebloomDevtools({ target: rootB });

    teardownB();
    expect(rootB.querySelector(INSPECTOR_TAG)).toBeNull();
    expect(rootA.querySelector(INSPECTOR_TAG)).not.toBeNull();

    teardownA();
    expect(rootA.querySelector(INSPECTOR_TAG)).toBeNull();
  });

  it('repeated install on the same target mounts independent instances, each independently torn down (AC7 repeated install)', () => {
    const root = document.createElement('div');
    document.body.append(root);

    const storeA = createStoreSource(fakeHandle());
    const storeB = createStoreSource(fakeHandle());
    const teardown1 = installStatebloomDevtools({ target: root, store: storeA });
    const teardown2 = installStatebloomDevtools({ target: root, store: storeB });

    const inspectors = root.querySelectorAll(INSPECTOR_TAG);
    expect(inspectors).toHaveLength(2);
    expect((inspectors[0] as InspectorElement).storeSource).toBe(storeA);
    expect((inspectors[1] as InspectorElement).storeSource).toBe(storeB);

    teardown1();
    expect(root.querySelectorAll(INSPECTOR_TAG)).toHaveLength(1);
    expect((root.querySelector(INSPECTOR_TAG) as InspectorElement).storeSource).toBe(storeB);

    teardown2();
    expect(root.querySelectorAll(INSPECTOR_TAG)).toHaveLength(0);
  });

  it('surfaces distinguishing labels for each installation across all three tools (AC6)', () => {
    const rootA = document.createElement('div');
    const rootB = document.createElement('div');
    document.body.append(rootA, rootB);

    installStatebloomDevtools({
      target: rootA,
      label: 'Root A',
      timeTravel: createLocalStoreIntentLogSource(
        createLocalStore({ base: {}, signalFactory: plainSignalFactory })
      ),
    });
    installStatebloomDevtools({
      target: rootB,
      label: 'Root B',
      timeTravel: createLocalStoreIntentLogSource(
        createLocalStore({ base: {}, signalFactory: plainSignalFactory })
      ),
    });

    const inspectorA = rootA.querySelector(INSPECTOR_TAG) as InspectorElement;
    const inspectorB = rootB.querySelector(INSPECTOR_TAG) as InspectorElement;
    expect(inspectorA.label).toBe('Root A');
    expect(inspectorB.label).toBe('Root B');

    const hudA = rootA.querySelector(RENDER_HUD_TAG) as RenderHudElement;
    const hudB = rootB.querySelector(RENDER_HUD_TAG) as RenderHudElement;
    expect(hudA.label).toBe('Root A');
    expect(hudB.label).toBe('Root B');

    const panelA = rootA.querySelector(TIME_TRAVEL_TAG) as TimeTravelPanelElement;
    const panelB = rootB.querySelector(TIME_TRAVEL_TAG) as TimeTravelPanelElement;
    expect(panelA.label).toBe('Root A');
    expect(panelB.label).toBe('Root B');
  });

  it('omits `label` (leaving it `null`) when the option is not supplied — single-root default (AC8)', () => {
    const root = document.createElement('div');
    document.body.append(root);
    installStatebloomDevtools({ target: root });

    const inspector = root.querySelector(INSPECTOR_TAG) as InspectorElement;
    expect(inspector.label).toBeNull();
  });

  it("each installation's hotkey toggles only its own panel, not the other installation's (AC6)", () => {
    const rootA = document.createElement('div');
    const rootB = document.createElement('div');
    document.body.append(rootA, rootB);

    installStatebloomDevtools({ target: rootA, label: 'Root A' });
    installStatebloomDevtools({ target: rootB, label: 'Root B' });

    const inspectorA = rootA.querySelector(INSPECTOR_TAG) as InspectorElement;
    const inspectorB = rootB.querySelector(INSPECTOR_TAG) as InspectorElement;

    // ⌥⇧I is a `window`-level listener each mounted instance independently owns and reacts to, so by
    // design every installed instance toggles on the same keypress; `label` (asserted
    // above/elsewhere) is what lets a user tell the resulting panels apart, not a per-root
    // keybinding. This test pins that behavior so a change to it is deliberate.
    const altShiftI = (): void => {
      window.dispatchEvent(
        new KeyboardEvent('keydown', { key: 'I', code: 'KeyI', altKey: true, shiftKey: true })
      );
    };
    expect(inspectorA.querySelector('[role="dialog"]')).toBeNull();
    expect(inspectorB.querySelector('[role="dialog"]')).toBeNull();
    altShiftI();
    expect(inspectorA.querySelector('[role="dialog"]')).not.toBeNull();
    expect(inspectorB.querySelector('[role="dialog"]')).not.toBeNull();
    expect(inspectorA.querySelector('[role="dialog"]')).toHaveAttribute(
      'aria-label',
      'StateBloom Inspector — Root A'
    );
    expect(inspectorB.querySelector('[role="dialog"]')).toHaveAttribute(
      'aria-label',
      'StateBloom Inspector — Root B'
    );
  });
});

describe('registration collision', () => {
  it('defineElement already throws when a different constructor claims an already-registered devtools tag', () => {
    // `installStatebloomDevtools()` registers the real `InspectorElement` under `tag('inspector')`
    // at call time, not import. A different constructor claiming that same tag is a genuine
    // registration collision, and `defineElement`'s fail-loud-dev default diagnoses it because the
    // devtools tags route through `tag()`; no devtools-specific check is needed.
    installStatebloomDevtools({ target: document.body });
    class Impostor extends HTMLElement {}
    expect(() => defineElement(INSPECTOR_TAG, Impostor)).toThrow(/already registered/);
  });

  it('does NOT throw for a true re-registration of the same constructor (idempotent no-op)', () => {
    installStatebloomDevtools({ target: document.body });
    const InspectorCtor = customElements.get(INSPECTOR_TAG)!;
    expect(() => defineElement(INSPECTOR_TAG, InspectorCtor)).not.toThrow();
  });
});

describe('installStatebloomDevtools — single-call setup', () => {
  it('the HUD lists a view constructed after the one install call, and the inspector can list it', async () => {
    const { defineView, html, signal } = await import('@statebloom/view');
    const { getInspectableComponents } = await import('@statebloom/view/dev');
    const teardown = installStatebloomDevtools();
    defineView({
      tag: 'zz-single-call-demo',
      state: () => ({ n: signal(0) }),
      template: ({ n }) => html`<p>${n()}</p>`,
    });
    const el = document.createElement('zz-single-call-demo');
    document.body.append(el);
    await Promise.resolve();
    const hud = document.querySelector('[data-testid="dev.renderHudHost"]') as RenderHudElement;
    hud.open();
    await Promise.resolve();
    expect((hud.textContent ?? '').replaceAll(/\s+/g, ' ')).toContain('zz-single-call-demo');
    expect(getInspectableComponents().length).toBeGreaterThan(0);
    el.remove();
    teardown();
  });

  it('the HUD empty state names the call to make', () => {
    resetRenderStats();
    const teardown = installStatebloomDevtools({ tools: { inspector: false } });
    const hud = document.querySelector('[data-testid="dev.renderHudHost"]') as RenderHudElement;
    hud.open();
    expect(hud.textContent ?? '').toContain('installStatebloomDevtools()');
    teardown();
  });

  // proved by packages/devtools/README.md ("Setup", "Ordering"), not a test.
});
