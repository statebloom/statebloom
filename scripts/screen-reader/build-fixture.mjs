#!/usr/bin/env node
// Builds fixture.ts beside the built gallery (examples/gallery/dist), which must exist. Run by
// .github/workflows/screen-reader-evidence.yml after the gallery build.
import { build } from 'esbuild';
import { copyFile, readFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const gallery = join(here, '../../examples/gallery');

await build({
  bundle: true,
  format: 'esm',
  logLevel: 'warning',
  outfile: join(gallery, 'dist/fixture.js'),
  // Resolved from the gallery, whose dependencies the fixture uses.
  stdin: {
    contents: await readFile(join(here, 'fixture.ts'), 'utf8'),
    loader: 'ts',
    resolveDir: gallery,
    sourcefile: 'fixture.ts',
  },
  target: 'es2022',
});
await copyFile(join(here, 'fixture.html'), join(gallery, 'dist/fixture.html'));
