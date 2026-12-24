// scripts/gen-statebloom-intro.mjs under `check-statebloom-generated`: the definition of
// StateBloom is the same text in five places, so a copy reworded by hand fails the check, and so
// does a page that stops rendering the shared `DEFINITION`. Each case runs on a scratch copy of the
// files involved.

import { cpSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterAll, describe, expect, it } from 'vitest';
import { DEFINITION_PAGES, generateIntro, INTRO_ARTIFACTS } from '../gen-statebloom-intro.mjs';
import { checkGenerated } from '../lib/statebloom-generated.mjs';
import { COUNTER_SOURCE, DEFINITION, SIZE_BUDGET } from '../../site/scripts/lib/intro.mjs';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '../..');
const scratch = mkdtempSync(join(tmpdir(), 'statebloom-intro-'));
afterAll(() => rmSync(scratch, { recursive: true, force: true }));

const INPUTS = [...INTRO_ARTIFACTS, ...DEFINITION_PAGES, COUNTER_SOURCE, SIZE_BUDGET];

let copies = 0;
function copyRoot(): string {
  const root = join(scratch, String(++copies));
  for (const rel of INPUTS) {
    mkdirSync(dirname(join(root, rel)), { recursive: true });
    cpSync(join(ROOT, rel), join(root, rel));
  }
  return root;
}

const check = (root: string) =>
  checkGenerated({
    root,
    generate: () => generateIntro({ root }),
    committed: INTRO_ARTIFACTS,
    generated: { dirs: [], files: [] },
  });

describe('the definition guard', () => {
  it('passes on the committed files', async () => {
    expect(await check(copyRoot())).toEqual([]);
  });

  it.each(INTRO_ARTIFACTS)('fails when %s words the definition differently', async (rel) => {
    const root = copyRoot();
    const file = join(root, rel);
    const text = readFileSync(file, 'utf8');
    expect(text).toContain(DEFINITION);
    writeFileSync(file, text.replace(DEFINITION, 'StateBloom is a local-first UI toolkit.'));
    const stale = await check(root);
    expect(stale.map(({ path }) => path)).toEqual([rel]);
    expect(readFileSync(file, 'utf8')).toBe(text);
  });

  it.each(DEFINITION_PAGES)('fails when %s renders its own wording instead', (rel) => {
    const root = copyRoot();
    const file = join(root, rel);
    const text = readFileSync(file, 'utf8');
    // Every use of DEFINITION after the import becomes a sentence of its own.
    const importEnd = text.indexOf("intro.mjs';") + "intro.mjs';".length;
    const own = "'StateBloom is a local-first UI toolkit.'";
    writeFileSync(
      file,
      text.slice(0, importEnd) + text.slice(importEnd).replaceAll(/\bDEFINITION\b/g, own)
    );
    expect(() => generateIntro({ root })).toThrow(rel);
  });
});
