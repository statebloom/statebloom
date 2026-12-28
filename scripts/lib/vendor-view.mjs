#!/usr/bin/env node
// Writes `template/vendor/statebloom-view.js`, the one file the scaffold's `no-build.html` page
// loads: the root entry of `@statebloom/view`, lit-html and whatever else that entry reaches, as one
// ES module, with the licence text of every bundled package at its top. `create-statebloom` runs it
// in `build` and `prepack`, so the file in a release is made from the sources of that release.
// `check:create-statebloom-nobuild` compares the packed file with this function's result.
//
// `process.env.NODE_ENV` is not replaced and nothing is minified: the file behaves like the built
// `dist` loaded through an import map, so StateBloom's development diagnostics run on the page.
import { build } from 'esbuild';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { dirname, join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import { isEntryPoint } from './entry-point.mjs';

const repoRoot = join(dirname(fileURLToPath(import.meta.url)), '../..');
const packageDir = join(repoRoot, 'packages/create-statebloom');

export const VENDOR_PATH = 'vendor/statebloom-view.js';

/** The directory of the package that holds `file`: the closest one with a `package.json` name. */
async function owningPackage(file) {
  for (let dir = dirname(file); dir !== dirname(dir); dir = dirname(dir)) {
    const manifest = await readFile(join(dir, 'package.json'), 'utf8').catch(() => undefined);
    if (manifest === undefined) continue;
    const { name, version } = JSON.parse(manifest);
    if (name !== undefined) return { dir, id: `${name}@${version}` };
  }
  throw new Error(`no package.json above ${file}`);
}

/** The comment with each bundled package's LICENSE and NOTICE; packages with one text share it. */
async function licenceComment(inputs) {
  const packages = new Map();
  for (const input of inputs) {
    const { id, dir } = await owningPackage(join(repoRoot, input));
    packages.set(id, dir);
  }
  const texts = new Map();
  for (const [id, dir] of [...packages].sort(([a], [b]) => a.localeCompare(b))) {
    const parts = [(await readFile(join(dir, 'LICENSE'), 'utf8')).trim()];
    const notice = await readFile(join(dir, 'NOTICE'), 'utf8').catch(() => undefined);
    if (notice !== undefined) parts.push(notice.trim());
    const text = parts.join('\n\n');
    texts.set(text, [...(texts.get(text) ?? []), id]);
  }
  const blocks = [...texts].map(([text, ids]) => `${ids.join(', ')}\n\n${text}`);
  return `/*!\n${blocks.join('\n\n----\n\n').replaceAll('*/', '* /')}\n*/\n`;
}

/** The text of the vendored file, built from the current `dist` of the bundled packages. */
export async function bundleView() {
  const result = await build({
    stdin: { contents: "export * from '@statebloom/view';\n", resolveDir: packageDir },
    absWorkingDir: repoRoot,
    bundle: true,
    format: 'esm',
    // 'browser' would replace `process.env.NODE_ENV`; see the header.
    platform: 'neutral',
    target: 'es2022',
    legalComments: 'none',
    metafile: true,
    write: false,
  });
  const inputs = Object.keys(result.metafile.inputs).filter((input) => input !== '<stdin>');
  return `// ${relative(packageDir, fileURLToPath(import.meta.url))} wrote this file. Do not edit it.
${await licenceComment(inputs)}${result.outputFiles[0].text}`;
}

if (isEntryPoint(import.meta.url)) {
  const target = join(packageDir, 'template', VENDOR_PATH);
  await mkdir(dirname(target), { recursive: true });
  await writeFile(target, await bundleView(), 'utf8');
}
