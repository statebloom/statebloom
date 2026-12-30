// Writes public/try/frame/statebloom-view.js, the copy of `@statebloom/view` that the editable
// example of /no-build/ runs: the same bundle `no-build.html` of a new project loads
// (scripts/lib/vendor-view.mjs). Needs the built `dist/` of the packages.
import { writeFile } from 'node:fs/promises';
import { bundleView } from '../../scripts/lib/vendor-view.mjs';

await writeFile(
  new URL('../public/try/frame/statebloom-view.js', import.meta.url),
  await bundleView(),
  'utf8'
);
