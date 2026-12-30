// The structural check that the reference app uses no kernel internals. Its write-path surface
// (bookmark-app.ts: overlay definition, mutation adapter, commands, submit port) builds on the
// `@statebloom/store` barrel alone. Its store worker adds `@statebloom/store/worker`, and nothing of the
// example imports `@statebloom/store/internal` or an application package. We assert it by reading the
// modules' own source (Vite `?raw`), as @statebloom/store's own guard does.
import { describe, expect, it } from 'vitest';
import appSource from './bookmark-app.ts?raw';
import rowsSource from './bookmark-rows.ts?raw';
import storeSource from './bookmark-store.ts?raw';
import serverSource from './fake-server.ts?raw';
import feedSource from './feed.ts?raw';
import inProcessSource from './in-process.ts?raw';
import pageSource from './page.ts?raw';
import schemaSource from './schema.ts?raw';
import workerSource from './store.worker.ts?raw';

// Import specifiers only (the `from '…'` targets), not raw substrings, so the boundary comments in
// bookmark-app.ts that name forbidden targets do not trip the guard.
const packagesOf = (...sources: string[]): string[] => {
  const specifiers = sources.flatMap((source) =>
    [...source.matchAll(/\bfrom '([^']+)'/g)].map((m) => m[1] ?? '')
  );
  return [...new Set(specifiers.filter((s) => !s.startsWith('.')))].sort();
};

describe('bookmark-app.ts builds on the kernel public API only', () => {
  it('imports only the stable @statebloom/store barrel and the shared id brands', () => {
    expect(packagesOf(appSource)).toEqual(['@statebloom/core', '@statebloom/store']);
  });
});

describe('the reference consumer builds on the supported entries only', () => {
  it('imports @statebloom/store/worker in its store worker, and /internal nowhere', () => {
    expect(packagesOf(workerSource, storeSource)).toEqual([
      '@statebloom/store',
      '@statebloom/store/worker',
    ]);
    expect(packagesOf(rowsSource, serverSource, feedSource, inProcessSource, schemaSource)).toEqual(
      ['@statebloom/core', '@statebloom/store', '@statebloom/store/worker']
    );
    expect(packagesOf(pageSource)).toEqual([
      '@statebloom/core',
      '@statebloom/store',
      '@statebloom/ui/conflict-notice',
      '@statebloom/view',
    ]);
  });
});
