// @vitest-environment happy-dom
// DOM coverage for the accessible pending/error/focus states and for interaction-triggered lazy
// loading with dedup across independently mounted consumers. Uses the plain-DOM-API testing style
// of the sibling `devtools-demo` package (`document.createElement`/`.click()`/`querySelector`), not
// a testing-library dependency.
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createLazyComponent, type LazyComponent } from '@statebloom/view/async';
import {
  LAZY_PANEL_LOADER_TAG,
  createLazyPanelLoaderElement,
  defineLazyPanelLoader,
} from './lazy-panel-loader.js';
import { HEAVY_PANEL_TAG } from './heavy-panel.js';
import { scaledTimeout } from './timeout-scale.test.support.js';

function deferred<T>(): { promise: Promise<T>; resolve: (value: T) => void } {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((res) => {
    resolve = res;
  });
  return { promise, resolve };
}

afterEach(() => {
  document.body.replaceChildren();
});

let tagSeq = 0;
const freshTag = (): `${string}-${string}` => `sb-lazy-panel-loader-test-${tagSeq++}`;

function mount(tag: string): HTMLElement {
  const el = document.createElement(tag);
  document.body.append(el);
  return el;
}

function clickButton(host: HTMLElement, textContent: string): void {
  const button = [...host.querySelectorAll('button')].find((b) =>
    b.textContent?.includes(textContent)
  );
  expect(button, `expected a button containing "${textContent}"`).toBeTruthy();
  // A real activation focuses the button first; `click()` alone does not.
  button!.focus();
  button!.click();
}

describe('lazy-panel-loader demo ', () => {
  it('starts idle with a "Load heavy panel" trigger, not yet loading', () => {
    const tag = freshTag();
    const fake = createLazyComponent<CustomElementConstructor>(() =>
      Promise.resolve(class extends HTMLElement {})
    );
    createLazyPanelLoaderElement(tag, fake); // defineView registers `tag` internally
    const host = mount(tag);
    expect(host.querySelector('button')?.textContent).toContain('Load heavy panel');
    expect(host.querySelector('[role="status"]')).toBeNull();
  });

  it('clicking the trigger shows an accessible pending announcement (AC6)', () => {
    const tag = freshTag();
    const d = deferred<CustomElementConstructor>();
    const fake = createLazyComponent<CustomElementConstructor>(() => d.promise);
    createLazyPanelLoaderElement(tag, fake);
    const host = mount(tag);

    clickButton(host, 'Load heavy panel');

    const status = host.querySelector('[role="status"]');
    expect(status).toBeTruthy();
    expect(status?.getAttribute('aria-live')).toBe('polite');
    expect(status?.textContent).toContain('Loading');
  });

  it('a genuine failure shows an accessible error announcement with a retry action (AC6)', async () => {
    const tag = freshTag();
    const boom = new Error('network down');
    const fake = createLazyComponent<CustomElementConstructor>(() => Promise.reject(boom));
    createLazyPanelLoaderElement(tag, fake);
    const host = mount(tag);

    clickButton(host, 'Load heavy panel');
    await vi.waitFor(() => expect(host.querySelector('[role="alert"]')).toBeTruthy(), {
      timeout: scaledTimeout(1000),
    });

    const alert = host.querySelector('[role="alert"]');
    expect(alert?.textContent).toContain("Couldn't load");
    const retry = [...host.querySelectorAll('button')].find((b) =>
      b.textContent?.includes('Retry')
    );
    expect(retry).toBeTruthy();
  });

  it('keeps focus on the button while loading and after a failure', async () => {
    const tag = freshTag();
    let fail!: (reason: Error) => void;
    let calls = 0;
    const fake = createLazyComponent<CustomElementConstructor>(() => {
      calls++;
      return new Promise((_, reject) => {
        fail = reject;
      });
    });
    createLazyPanelLoaderElement(tag, fake);
    const host = mount(tag);
    const button = host.querySelector('button')!;

    clickButton(host, 'Load heavy panel');
    expect(host.querySelector('[role="status"]')).toBeTruthy();
    expect(document.activeElement).toBe(button);
    expect(button.getAttribute('aria-disabled')).toBe('true');

    fail(new Error('network down'));
    await vi.waitFor(() => expect(host.querySelector('[role="alert"]')).toBeTruthy(), {
      timeout: scaledTimeout(1000),
    });
    expect(document.activeElement).toBe(button);
    expect(button.textContent).toContain('Retry');
    expect(button.getAttribute('aria-disabled')).toBe('false');

    clickButton(host, 'Retry');
    expect(host.querySelector('[role="status"]')).toBeTruthy();
    expect(document.activeElement).toBe(button);
    expect(calls).toBe(2);
  });

  it('retry after a failure starts a fresh attempt and succeeds, moving focus to the loaded region (AC6/AC7)', async () => {
    const tag = freshTag();
    let callCount = 0;
    class FakePanel extends HTMLElement {}
    const fake = createLazyComponent<CustomElementConstructor>(() => {
      callCount++;
      if (callCount === 1) return Promise.reject(new Error('first attempt fails'));
      return Promise.resolve(FakePanel);
    });
    createLazyPanelLoaderElement(tag, fake);
    const host = mount(tag);

    clickButton(host, 'Load heavy panel');
    await vi.waitFor(() => expect(host.querySelector('[role="alert"]')).toBeTruthy(), {
      timeout: scaledTimeout(1000),
    });

    clickButton(host, 'Retry');
    await vi.waitFor(
      () => expect(host.querySelector('[data-testid="heavy-panel-host"]')).toBeTruthy(),
      { timeout: scaledTimeout(1000) }
    );

    expect(callCount).toBe(2);
    expect(host.querySelector('[role="alert"]')).toBeNull();
    // Focus expectation: the newly available region receives focus once it exists.
    const panelHost = host.querySelector<HTMLElement>('[data-testid="heavy-panel-host"]');
    await vi.waitFor(() => expect(document.activeElement).toBe(panelHost), {
      timeout: scaledTimeout(1000),
    });
  });

  // Real interaction-triggered lazy loading, exercised through the public entry point
  // (`defineLazyPanelLoader`) against a real dynamic `import('./heavy-panel.js')`, not a fake
  // loader, and across two independently mounted host instances sharing the one module-scope
  // `LazyComponent`. This proves the dedup contract at the demo's own public surface, not just
  // inside `createLazyComponent`'s unit tests.
  describe('the real, production entry point (defineLazyPanelLoader)', () => {
    it('loads the real heavy-panel chunk on click and dedupes across independently-mounted host instances', async () => {
      defineLazyPanelLoader();
      const hostA = mount(LAZY_PANEL_LOADER_TAG);
      const hostB = document.createElement(LAZY_PANEL_LOADER_TAG);
      document.body.append(hostB);

      clickButton(hostA, 'Load heavy panel');
      clickButton(hostB, 'Load heavy panel'); // races the same shared LazyComponent

      await vi.waitFor(
        () =>
          expect(hostA.querySelector(HEAVY_PANEL_TAG)?.textContent).toContain('Heavy panel loaded'),
        { timeout: scaledTimeout(1000) }
      );
      await vi.waitFor(
        () =>
          expect(hostB.querySelector(HEAVY_PANEL_TAG)?.textContent).toContain('Heavy panel loaded'),
        { timeout: scaledTimeout(1000) }
      );
      // Both host instances render the same registered element: one shared import/registration,
      // not two independent ones (the tag would have thrown a defineElement collision otherwise).
      expect(customElements.get(HEAVY_PANEL_TAG)).toBeDefined();
    });
  });

  // Type-level/naming assertion this test file's imports already exercise: LazyComponent<T> is a real
  // exported type from the runtime package, used here exactly as an app would.
  it('createLazyPanelLoaderElement accepts any LazyComponent<CustomElementConstructor>', () => {
    const tag = freshTag();
    const fake: LazyComponent<CustomElementConstructor> = createLazyComponent(() =>
      Promise.resolve(class extends HTMLElement {})
    );
    expect(() => createLazyPanelLoaderElement(tag, fake)).not.toThrow();
  });
});
