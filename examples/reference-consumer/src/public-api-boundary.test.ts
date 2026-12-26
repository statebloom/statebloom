// The structural check that the reference app uses no kernel internals. The reference app's
// write-path surface (bookmark-app.ts: descriptor, mutation adapter, commands, the
// create/edit/conflict coordinator assembly) must build on the stable public
// `@statebloom/local-first` barrel alone, never the deeper `@statebloom/local-first/internal`
// composition seam, and never any application package. We assert it by reading the module's own
// source (Vite `?raw`), as @statebloom/local-first's own guard does.
import { describe, expect, it } from 'vitest';
import appSource from './bookmark-app.ts?raw';

// Import specifiers only (the `from '…'` targets), not raw substrings, so the boundary comments in
// bookmark-app.ts that name forbidden targets do not trip the guard.
const specifiers = [...appSource.matchAll(/\bfrom '([^']+)'/g)].map((m) => m[1] ?? '');

describe('bookmark-app.ts builds on the kernel public API only', () => {
  it('imports only the stable @statebloom/local-first barrel and the shared id brands', () => {
    const external = [...new Set(specifiers.filter((s) => !s.startsWith('.')))].sort();
    expect(external).toEqual(['@statebloom/core', '@statebloom/local-first']);
  });

  it('does not reach into the internal composition seam or any application package', () => {
    const forbidden = specifiers.filter(
      (s) => s === '@statebloom/local-first/internal' || s.startsWith('tg_')
    );
    expect(forbidden).toEqual([]);
  });
});
