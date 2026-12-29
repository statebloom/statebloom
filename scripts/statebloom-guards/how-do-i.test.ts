// scripts/gen-statebloom-how-do-i.mjs under `check-statebloom-generated`: the "What the framework
// handles for you" table of both skill copies is stamped from site/scripts/lib/how-do-i.mjs, so a row
// edited in a skill copy fails the check, and so does a page that stops rendering the shared rows.
// Each case runs on a scratch copy of the files involved.

import { cpSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterAll, describe, expect, it } from 'vitest';
import { generateHowDoI, HOW_DO_I_ARTIFACTS, HOW_DO_I_PAGES } from '../gen-statebloom-how-do-i.mjs';
import { checkGenerated } from '../lib/statebloom-generated.mjs';
import { HOST_EXAMPLES } from '../../site/scripts/lib/host-examples.mjs';
import { howDoITable } from '../../site/scripts/lib/how-do-i.mjs';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '../..');
const scratch = mkdtempSync(join(tmpdir(), 'statebloom-how-do-i-'));
afterAll(() => rmSync(scratch, { recursive: true, force: true }));

let copies = 0;
function copyRoot(): string {
  const root = join(scratch, String(++copies));
  const sources = HOST_EXAMPLES.map(({ file }) => file);
  for (const rel of [...HOW_DO_I_ARTIFACTS, ...HOW_DO_I_PAGES, ...sources]) {
    mkdirSync(dirname(join(root, rel)), { recursive: true });
    cpSync(join(ROOT, rel), join(root, rel));
  }
  return root;
}

const check = (root: string) =>
  checkGenerated({
    root,
    generate: () => generateHowDoI({ root }),
    committed: HOW_DO_I_ARTIFACTS,
    generated: { dirs: [], files: [] },
  });

describe('the How do I table guard', () => {
  it('passes on the committed files', async () => {
    expect(await check(copyRoot())).toEqual([]);
  });

  it('keeps both skill copies byte-identical', () => {
    const [first, second] = HOW_DO_I_ARTIFACTS.map((rel) => readFileSync(join(ROOT, rel), 'utf8'));
    expect(second).toBe(first);
  });

  it.each(HOW_DO_I_ARTIFACTS)('fails when a row of %s was edited by hand', async (rel) => {
    const root = copyRoot();
    const file = join(root, rel);
    const text = readFileSync(file, 'utf8');
    expect(text).toContain(howDoITable());
    const row = '`signal` from `@statebloom/view`';
    writeFileSync(file, text.replace(row, '`state` from `@statebloom/view`'));
    const stale = await check(root);
    expect(stale.map(({ path }) => path)).toEqual([rel]);
    expect(readFileSync(file, 'utf8')).toBe(text);
  });

  it.each(HOW_DO_I_PAGES)('fails when %s renders rows of its own instead', (rel) => {
    const root = copyRoot();
    const file = join(root, rel);
    const text = readFileSync(file, 'utf8');
    writeFileSync(file, text.replaceAll('HOW_DO_I', 'OWN_ROWS'));
    expect(() => generateHowDoI({ root })).toThrow(rel);
  });
});
