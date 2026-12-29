import { expect, it } from 'vitest';
import { buildApp } from '../../reference-consumer/src/build-app';

// The browser tests build the worker too, so this says which engine they ran on.
it.each([
  ['sqlite', 'sqlite3'],
  ['tanstack', null],
])('the page of reference-consumer on %s has that engine in its worker', async (engine, own) => {
  process.env['SPIKE_ENGINE'] = engine;
  const files = await buildApp();
  delete process.env['SPIKE_ENGINE'];
  const worker = String(files.get('/worker.js'));
  const wasm = [...files.keys()].filter((it) => it.endsWith('.wasm'));
  if (own === null) expect(worker).toContain('createLiveQueryCollection');
  else expect(wasm.some((it) => it.includes(own))).toBe(true);
  // The store still names PGlite as its default, so the file may be built; only the engine given is opened.
  expect(worker).toContain(engine === 'sqlite' ? 'openSqlite' : 'TanStackEngine');
});
