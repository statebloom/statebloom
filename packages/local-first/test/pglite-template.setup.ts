// Boots every in-memory PGlite in a test file from one initialised data directory instead of
// running initdb per engine.
//
// Measured on four engine boots under vitest (load ~24): `engine-ready` (PGlite.create) took
// 408–674 ms of a 414–683 ms boot; the client schema apply and first query took ~5 ms together.
// Inside PGlite.create, a `memory://` engine with no data runs initdb in a second WASM instance,
// dumps that cluster and loads it into the real one — ~330 ms of the ~400 ms. Loading an already
// initialised tarball (`loadDataDir`) instead brings the create to ~70 ms.
//
// So the first in-memory create in a file builds that tarball once (a stock create, then
// `dumpDataDir`), and every in-memory create after it — including that first caller's own engine —
// is a fresh WASM instance loaded from it. Nothing is shared between engines but the immutable
// tarball, so each test still gets its own empty database (`pglite-template.test.ts` checks it).
//
// Only a bare in-memory create is rewritten. Any other option (extensions, user, database, initdb
// params, an explicit `loadDataDir`) could make initdb produce a different cluster than the
// template, and a filesystem `dataDir` must keep its own contents (a persistence test
// reopens one), so those go to PGlite untouched.
//
// Test-only, and outside `src/` on purpose: nothing here is compiled into the published `dist/`
// (`files` filters only `*.test.*`), and it adds no export. `vitest.config.ts` lists it in
// `setupFiles`.
import { vi } from 'vitest';
import type * as PgliteModule from '@electric-sql/pglite';
import type { PGlite as StockPGlite, PGliteOptions } from '@electric-sql/pglite';

vi.mock('@electric-sql/pglite', async (importOriginal) => {
  const actual = await importOriginal<typeof PgliteModule>();
  const Stock = actual.PGlite;
  let template: Promise<Blob> | undefined;

  async function create(
    dataDirOrOptions?: string | PGliteOptions,
    options?: PGliteOptions
  ): Promise<StockPGlite> {
    const opts: PGliteOptions =
      typeof dataDirOrOptions === 'string'
        ? { dataDir: dataDirOrOptions, ...options }
        : (dataDirOrOptions ?? {});
    const { dataDir, ...rest } = opts;
    const inMemory = dataDir === undefined || dataDir === '' || dataDir.startsWith('memory://');
    if (!inMemory || Object.keys(rest).length > 0) return Stock.create(opts);
    template ??= Stock.create('memory://').then(async (seed) => {
      try {
        return await seed.dumpDataDir('none');
      } finally {
        await seed.close();
      }
    });
    return Stock.create({ ...opts, loadDataDir: await template });
  }

  const PGlite = new Proxy(Stock, {
    get: (target, prop, receiver) =>
      prop === 'create' ? create : Reflect.get(target, prop, receiver),
  });
  return { ...actual, PGlite };
});
