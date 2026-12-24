#!/usr/bin/env node
// sync-gallery.mjs
//
// Copies the built component gallery (examples/gallery/dist/) to public/gallery/, replacing what is
// there, so the Astro build ships it at /gallery/index.html and the component pages can embed
// it. public/gallery/ is build output and git-ignored. The gallery builds with relative asset URLs,
// so the copied document works under /gallery/ unchanged, except for one addition: a footer with
// the site's copyright notice (lib/copyright.mjs), because the gallery is reachable on its own at
// /gallery/. The gallery's own CSS (examples/gallery/src/gallery.css, `.gallery-footer`) styles it
// and hides it in the single-demo view (`?section=`), which the component pages frame.
//
// The gallery is a workspace package and site/ is not in the workspace, so this script does not
// build it: `pnpm build:site` at the repository root runs `pnpm --filter gallery... run build`
// first. Run alone (`npm run sync:gallery`), it fails when there is no build to copy.

import { cpSync, existsSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { COPYRIGHT_HTML } from './lib/copyright.mjs';

const SITE_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const SOURCE = path.resolve(SITE_ROOT, '..', 'examples', 'gallery', 'dist');
const TARGET = path.join(SITE_ROOT, 'public', 'gallery');

if (!existsSync(path.join(SOURCE, 'index.html'))) {
  console.error(
    `sync-gallery: ${path.join(SOURCE, 'index.html')} does not exist. Build the gallery first: ` +
      'run `pnpm --filter gallery... run build` at the repository root (pnpm build:site does it).'
  );
  process.exit(1);
}

rmSync(TARGET, { recursive: true, force: true });
cpSync(SOURCE, TARGET, { recursive: true });
console.log(`sync-gallery: copied ${SOURCE} to ${TARGET}.`);

const indexPath = path.join(TARGET, 'index.html');
const html = readFileSync(indexPath, 'utf8');
if (!html.includes('</body>')) {
  console.error(`sync-gallery: ${indexPath} has no </body> to put the copyright footer before.`);
  process.exit(1);
}
writeFileSync(
  indexPath,
  html.replace('</body>', () => `<footer class="gallery-footer"><p>${COPYRIGHT_HTML}</p></footer></body>`),
  'utf8'
);
console.log('sync-gallery: added the copyright footer to gallery/index.html.');
