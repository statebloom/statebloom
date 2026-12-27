// @vitest-environment happy-dom
// Node only: hides `process` and mocks modules, as an import-map page would leave them.
//
// A page that loads this package through an import map, with no bundler, has no `process` global
// and maps only the packages it imports. The root entry must load and render there without
// `@statebloom/observe` or `@statebloom/core`: flush tracing loads them only where
// `process.env.NODE_ENV` can be read (`flush-trace.ts`). Here both packages throw when imported,
// and `process` is absent while the entry is evaluated, which is when that read happens.
//
// The test loads the entry once with `process` in place first. That reads every file the graph
// needs, so the second, measured evaluation (a fresh copy of every source module) touches no file
// while `process` is gone: the test runner's own file loading may need `process`, a page's does not.
import { afterEach, describe, expect, it, vi } from 'vitest';
import { freshTag } from '@statebloom/testing';

const UNRESOLVABLE = ['@statebloom/observe', '@statebloom/core'] as const;

afterEach(() => {
  for (const name of UNRESOLVABLE) vi.doUnmock(name);
  vi.resetModules();
  document.body.replaceChildren();
});

/** Evaluate a fresh copy of `load`'s module graph with `globalThis.process` removed. */
async function withoutProcess<T>(load: () => Promise<T>): Promise<T> {
  const g = globalThis as { process?: unknown };
  const saved = g.process;
  delete g.process;
  try {
    return await load();
  } finally {
    g.process = saved;
  }
}

describe('@statebloom/view loaded through an import map', () => {
  // A dynamic import: the entry must be evaluated fresh, after the mocks and with no `process`.
  const load = () => import('./index.js');

  it('loads and renders with no mapping for @statebloom/observe or @statebloom/core', async () => {
    await load();
    vi.resetModules();
    for (const name of UNRESOLVABLE) {
      vi.doMock(name, () => {
        throw new Error(`${name} has no import-map entry on this page`);
      });
    }
    const { defineView, html, signal } = await withoutProcess(load);

    const tag = freshTag('sb-import-map');
    defineView({
      tag,
      state: () => ({ count: signal(1) }),
      template: ({ count }) => html`<b>${count()}</b>`,
    });
    const el = document.createElement(tag);
    document.body.append(el);
    expect(el.textContent).toBe('1');
    // Nothing started a deferred load of either package: a rejected one would fail the run.
    await vi.dynamicImportSettled();
  });
});
