// A small repository with one gallery section and a conformance record, for the tests of what reads the
// records: the record checker, the release gate, the claim guard and the conformance pages.
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { GALLERY_CHECK, READERS, REVIEW_CRITERIA } from '../conformance/criteria.mjs';
import { sourceHash } from '../conformance/source-files.mjs';
import { CHECKS } from '../screen-reader/scenarios.mjs';

const RUN = 'https://github.com/statebloom/statebloom/actions/runs/1';
const scratch = mkdtempSync(join(tmpdir(), 'conformance-fixture-'));
let count = 0;

export type Entry = Record<string, unknown>;

export const write = (root: string, file: string, text: string): void => {
  mkdirSync(dirname(join(root, file)), { recursive: true });
  writeFileSync(join(root, file), text);
};

/** A repository with the section `badge`, whose component imports a helper by name from a barrel. */
export function repository(): string {
  count += 1;
  const root = join(scratch, String(count));
  const manifest = JSON.stringify({
    exports: { '.': { default: './dist/index.js' }, './*': { default: './dist/*.js' } },
    version: '0.1.0',
  });
  write(root, 'packages/ui/package.json', manifest);
  write(root, 'packages/view/package.json', manifest);
  write(root, 'packages/view/src/index.ts', "export { signal } from './signals.js';\n");
  write(root, 'packages/view/src/signals.ts', 'export const signal = 1;\n');
  write(
    root,
    'packages/ui/src/badge.ts',
    "import { tone } from './parts.js';\nexport const badge = () => tone;\nexport const badgeClass = badge;\nexport interface BadgeOptions {}\n"
  );
  write(
    root,
    'packages/ui/src/parts.ts',
    "export { tone } from './tone.js';\nexport { other } from './other.js';\n"
  );
  write(root, 'packages/ui/src/tone.ts', "export const tone = 'info';\n");
  write(root, 'packages/ui/src/other.ts', 'export const other = 1;\n');
  write(
    root,
    'examples/gallery/src/sections/badge.ts',
    "import { badge } from '@statebloom/ui/badge';\nexport const section = { id: 'badge', render: badge };\n"
  );
  return root;
}

export function validEntries(root: string): Entry[] {
  const base = {
    browser: { name: 'Chromium', version: '1' },
    date: '2026-01-31',
    notes: 'Observed.',
    os: 'Linux',
    result: 'pass',
    sourceHash: sourceHash(root, 'badge'),
    tool: { name: 'probe', version: '1' },
  };
  return [
    { ...base, check: GALLERY_CHECK, method: 'automated', run: RUN },
    ...Object.keys(REVIEW_CRITERIA).map((check) => ({ ...base, check, method: 'agent-review' })),
    ...Object.keys(CHECKS).flatMap((check) =>
      READERS.map(({ browser, platform, tool }) => ({
        ...base,
        browser: { name: browser, version: '1' },
        check,
        method: 'automated',
        platform,
        run: RUN,
        tool: { name: tool, version: '1' },
      }))
    ),
  ];
}

export const record = (root: string, entries: unknown, section = 'badge'): void =>
  write(root, `packages/ui/conformance/${section}.json`, JSON.stringify({ entries, section }));

/** Deletes every repository of this run. */
export const removeRepositories = (): void => rmSync(scratch, { force: true, recursive: true });
