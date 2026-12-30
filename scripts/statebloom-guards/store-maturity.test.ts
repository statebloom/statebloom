// The README of `@statebloom/store` says in one section how mature the package is, and no other text gives
// it a status of its own (#587). This fails when the section loses one of its facts, when a published text
// calls the package or its synced store experimental, and when a page that compares or explains the store
// stops linking to the section. Each case reads the committed files.

import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '../..');
const read = (rel: string): string => readFileSync(resolve(ROOT, rel), 'utf8');

/** What an adopter reads, at any depth: the docs, guides, skills, READMEs and changesets, the scaffold's
 * files, and the package descriptions. */
const PUBLISHED = ['*.astro', '*.md', 'packages/*/package.json', 'site/public/llms.txt'];

/** The words a reader sees: no tags, no link targets, no code marks. */
const prose = (text: string): string =>
  text
    .replaceAll(/<[^>]*>|\]\([^)]*\)|https?:\/\/\S+/g, ' ')
    .replaceAll('`', '')
    .replaceAll(/\s+/g, ' ');

/** The sentences that call the store, or a part of it, experimental. */
const claims = (text: string): string[] =>
  prose(text)
    .split(/(?<=[.:|])\s/)
    .filter(
      (sentence) =>
        /\bexperimental\b/i.test(sentence) &&
        /\bstores?\b|\bcreate\w*Store\b|@statebloom\/store/i.test(sentence)
    );

/** The README's section under `heading`. */
function section(text: string, heading: string): string {
  const from = text.indexOf(`\n## ${heading}\n`);
  if (from < 0) throw new Error(`the README has no section "${heading}"`);
  const to = text.indexOf('\n## ', from + 1);
  return text.slice(from, to < 0 ? undefined : to);
}

const README = 'packages/store/README.md';

describe('the maturity of @statebloom/store', () => {
  const { version } = JSON.parse(read('packages/store/package.json')) as { version: string };

  it.each([
    ['the version', new RegExp(`version \`${version.replaceAll('.', String.raw`\.`)}\``)],
    ['the test suites', /pnpm --filter @statebloom\/store test/],
    ['that no application outside the project uses it', /No application outside this project/],
    ['that nothing survives a reload', /online-first.*nothing survives a reload/s],
    ['what happens to an unanswered write', /\(#when-the-user-leaves-with-unsaved-writes\)/],
  ])('is stated in the README with %s', (_fact, stated) => {
    expect(section(read(README), 'Maturity')).toMatch(stated);
  });

  it('is what the table of entry points refers to', () => {
    expect(section(read(README), 'Three entry points')).toContain('(#maturity)');
  });

  it.each(['comparison', 'sync-policy'])('is linked from the page %s', (page) => {
    const text = read(`site/src/pages/${page}.astro`);
    expect(text).toMatch(
      /publicSourceUrl\('packages\/store\/README\.md', \{ suffix: '#maturity' \}\)/
    );
  });

  it('is nowhere called experimental', () => {
    const files = execFileSync('git', ['ls-files', '--', ...PUBLISHED], {
      cwd: ROOT,
      encoding: 'utf8',
    })
      .split('\n')
      .filter((path) => path !== '' && existsSync(resolve(ROOT, path)));
    expect(files).toEqual(expect.arrayContaining([README, 'site/src/pages/comparison.astro']));
    const found = files.flatMap((path) => claims(read(path)).map((claim) => `${path}: ${claim}`));
    expect(found).toEqual([]);
  });

  it.each([
    'The synced store of `@statebloom/store` is experimental: [what may change](x).',
    'An experimental synced store on PGlite.',
    '| `/worker` | Curated, for the experimental synced store. |',
    '<code>createSyncedStore</code> is experimental.',
  ])('is missed when a text says "%s"', (text) => {
    expect(claims(`A first sentence. ${text} A last one.`)).toHaveLength(1);
  });

  it('does not count another package as the store', () => {
    expect(claims('`@lit-labs/signals` is an experimental Labs package.')).toEqual([]);
  });
});
