// The worker store of `@statebloom/local-first` is experimental, and every place that introduces the
// package says so (#587). The one text that says what may change is the package README's; the others
// carry one line and a link to it. This fails when a place loses the status or the link. Remove it
// with the notice. Each case reads the committed files.

import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '../..');
const read = (rel: string): string => readFileSync(resolve(ROOT, rel), 'utf8');

const NOTICE_ANCHOR = 'the-worker-store-is-experimental';
const STATUS =
  /worker store\b[^.]{0,60}\bexperimental\b|\bexperimental\b[^.]{0,40}\bworker store\b/i;

interface Place {
  /** The part of the file that has to say it, where the whole file is too wide: from, then to. */
  readonly part?: readonly [from: string, to: string];
  readonly path: string;
  /** The description, and the notice itself, have nothing to link to. */
  readonly unlinked?: true;
}

const SKILL = '.agents/skills/statebloom/SKILL.md';
const PAGES = 'site/src/pages';

const PLACES: readonly Place[] = [
  { path: 'packages/local-first/package.json', part: ['"description"', '\n'], unlinked: true },
  {
    path: 'packages/local-first/README.md',
    part: ['## The worker store is', '## Two entry points'],
    unlinked: true,
  },
  {
    path: 'packages/local-first/README.md',
    part: ['## Two entry points', '## External dependencies'],
    unlinked: true,
  },
  { path: 'packages/local-first/CHANGELOG.md' },
  { path: 'README.md' },
  { path: `${PAGES}/comparison.astro`, part: ['<td>Ships a local data store</td>', '</tr>'] },
  { path: `${PAGES}/comparison.astro`, part: ['id="not-database"', 'id="not-framework"'] },
  { path: `${PAGES}/local-first-data.astro` },
  { path: `${PAGES}/local-first-sync.astro` },
  { path: `${PAGES}/api-reference.astro` },
  { path: `${PAGES}/index.astro` },
  { path: `${PAGES}/getting-started.astro` },
  { path: `${PAGES}/concepts.astro` },
  { path: `${PAGES}/security.astro` },
  { path: 'site/public/llms.txt' },
  { path: 'packages/view/skills/statebloom/SKILL.md' },
  { path: `packages/create-statebloom/template/${SKILL}` },
  { path: 'packages/create-statebloom/template/AGENTS.md' },
  { path: 'packages/create-statebloom/template/README.md' },
  { path: 'packages/create-statebloom/template-app/README.md' },
];

function partOf({ path, part }: Place, text: string): string {
  if (part === undefined) return text;
  const from = text.indexOf(part[0]);
  const to = text.indexOf(part[1], from + part[0].length);
  if (from < 0 || to < 0) throw new Error(`${path} has no part from ${part[0]} to ${part[1]}`);
  return text.slice(from, to);
}

/** The words a reader sees: no tags, no link targets, so no address can stand for the status. */
const prose = (text: string): string =>
  text
    .replaceAll(/<[^>]*>|\]\([^)]*\)|https?:\/\/\S+/g, ' ')
    .replaceAll('`', '')
    .replaceAll(/@statebloom\/[\w-]+(\/\w+)?/g, 'the package')
    .replaceAll(/\s+/g, ' ');

function carries(place: Place, text: string): boolean {
  const part = partOf(place, text);
  return STATUS.test(prose(part)) && (place.unlinked === true || part.includes(NOTICE_ANCHOR));
}

describe('the experimental status of the worker store', () => {
  it.each(PLACES)('is in $path', (place) => {
    expect(carries(place, read(place.path))).toBe(true);
  });

  it.each(PLACES)('is missed when $path loses it', (place) => {
    const text = read(place.path);
    const part = partOf(place, text);
    const without = (lost: RegExp) => text.replace(part, () => part.replaceAll(lost, ''));
    expect(carries(place, without(/experimental/gi))).toBe(false);
    if (!place.unlinked)
      expect(carries(place, without(new RegExp(NOTICE_ANCHOR, 'g')))).toBe(false);
  });
});
