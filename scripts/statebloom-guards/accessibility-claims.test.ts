// The claim guard: a published text may not say more about accessibility than the conformance records
// support. Each case is a small repository with one gallery section, run through the guard as a process.
import { spawnSync } from 'node:child_process';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterAll, describe, expect, it } from 'vitest';
import { CLAIMS } from '../conformance/claims.mjs';
import { readEvidence } from '../conformance/evidence.mjs';
import { CHECKS } from '../screen-reader/scenarios.mjs';
import {
  type Entry,
  record,
  removeRepositories,
  repository,
  validEntries,
  write,
} from './conformance-fixture.ts';

const GUARD = join(dirname(fileURLToPath(import.meta.url)), 'accessibility-claims.mjs');
const CLAIM = 'StateBloom components are accessible.';

afterAll(removeRepositories);

function guard(root: string) {
  const { status, stderr, stdout } = spawnSync(process.execPath, [GUARD, '--root', root], {
    encoding: 'utf8',
  });
  return { out: stdout + stderr, status };
}

const human = (root: string): Entry[] =>
  Object.keys(CHECKS).map((check) => ({
    ...validEntries(root).at(-1),
    check,
    method: 'human',
    run: undefined,
  }));

/** A repository whose record has what the scripts and the agent did, and `more`. */
function recorded(more: (root: string) => Entry[] = () => []): string {
  const root = repository();
  record(root, [...validEntries(root), ...more(root)]);
  return root;
}

function published(file: string, text: string, root = recorded()) {
  write(root, file, text);
  return guard(root);
}

describe('accessibility-claims', () => {
  it.each([
    ['a README', 'README.md', `# StateBloom\n\n${CLAIM}\n`],
    [
      'a claim wrapped over two lines',
      'README.md',
      'Every component was tested\nwith a screen reader.\n',
    ],
    ['a package README', 'packages/ui/README.md', 'A WCAG 2.2 AA compliant library.\n'],
    ['llms.txt', 'site/public/llms.txt', `# StateBloom\n\n> ${CLAIM}\n`],
    [
      'the definition',
      'site/scripts/lib/intro.mjs',
      "export const DEFINITION =\n  'StateBloom is an accessible component library.';\n",
    ],
    [
      'a package description',
      'packages/ui/package.json',
      JSON.stringify({
        description: 'Accessible components for StateBloom.',
        exports: { './*': { default: './dist/*.js' } },
      }),
    ],
    [
      'a page description',
      'site/src/pages/index.astro',
      '---\n---\n<DocsLayout\n  title="Home"\n  description="Fast, accessible components."\n>\n</DocsLayout>\n',
    ],
    ['a page', 'site/src/pages/index.astro', `---\n---\n<h1>Home</h1>\n<p>${CLAIM}</p>\n`],
    [
      'a gallery summary',
      'examples/gallery/src/sections/badge.ts',
      "import { badge } from '@statebloom/ui/badge';\nexport const section = { id: 'badge', summary: 'An accessible badge.', render: badge };\n",
    ],
    [
      'a doc comment',
      'packages/ui/src/other.ts',
      '/** Accessible by default. */\nexport const other = 1;\n',
    ],
    ['wording around the word', 'README.md', 'Accessibility is built in.\n'],
    ['a compound', 'README.md', 'Every StateBloom component is accessibility-tested.\n'],
    ['praise', 'README.md', 'The components have excellent accessibility.\n'],
    [
      'what is heard',
      'README.md',
      'Every component is announced correctly by NVDA and VoiceOver.\n',
    ],
    ['a standard that is followed', 'README.md', 'StateBloom follows WCAG 2.2.\n'],
    ['a standard as the aim', 'README.md', 'The components are built to WCAG 2.2.\n'],
    ['operation', 'README.md', 'Fully keyboard and screen-reader operable.\n'],
  ])('fails an overclaim in %s', (_name, file, text) => {
    expect(published(file, text)).toMatchObject({
      out: expect.stringContaining(`${file}: "`),
      status: 1,
    });
  });

  it('passes technical terms and text for contributors', () => {
    expect(published('README.md', 'Every control has an accessible name.\n')).toMatchObject({
      status: 0,
    });
    const root = recorded();
    write(root, 'README.md', '# StateBloom\n');
    expect(published('packages/ui/DESIGN.md', CLAIM, root)).toMatchObject({ status: 0 });
  });

  it('passes a reviewed sentence in its file only, and fails an entry that matches nothing', () => {
    const root = recorded();
    const text = 'Accessible components';
    write(root, 'README.md', `# ${text}\n`);
    const review = (file: string) =>
      write(
        root,
        'scripts/conformance/reviewed-wording.json',
        JSON.stringify([{ file, reason: 'A title.', text: `# ${text}` }])
      );
    review('README.md');
    expect(guard(root)).toMatchObject({ status: 0 });
    write(root, 'packages/ui/README.md', `# ${text}\n`);
    expect(guard(root)).toMatchObject({
      out: expect.stringContaining('packages/ui/README.md: "'),
      status: 1,
    });
    write(root, 'packages/ui/README.md', '# UI\n');
    write(root, 'README.md', '# StateBloom\n');
    expect(guard(root)).toMatchObject({
      out: expect.stringContaining('is no longer in README.md'),
      status: 1,
    });
  });

  it('passes the claim once a person listened, and fails it again when the code changes', () => {
    const root = recorded(human);
    expect(published('README.md', CLAIM, root)).toMatchObject({ status: 0 });
    write(root, 'packages/ui/src/tone.ts', "export const tone = 'warning';\n");
    expect(guard(root)).toMatchObject({
      out: expect.stringContaining('no current human screen reader result for 1 of 1 sections'),
      status: 1,
    });
  });
});

describe('a claim that names a technology', () => {
  // What a person did on a Mac says nothing about a phone or another technology.
  const by = (root: string, tool: string, platform: string): Entry[] =>
    human(root).map((entry) => ({
      ...entry,
      ...(platform === 'Android' || platform === 'iOS' ? { device: 'A phone' } : {}),
      platform,
      tool: { name: tool, version: '1' },
    }));

  it.each([
    ['Tested with TalkBack.', 'TalkBack', 'Android'],
    ['Works with Voice Control on a Mac.', 'Voice Control', 'macOS'],
    ['The table works with screen magnifiers on Windows.', 'Magnifier', 'Windows'],
    ['Tested with VoiceOver on iPhone.', 'VoiceOver', 'iOS'],
  ])('"%s" needs a record of it, which a Mac record is not', (text, tool, platform) => {
    const mac = recorded((root) => by(root, 'VoiceOver', 'macOS'));
    expect(published('README.md', `${text}\n`, mac)).toMatchObject({
      out: expect.stringContaining(`with ${tool} on ${platform}`),
      status: 1,
    });
    const tried = recorded((root) => [
      ...by(root, 'VoiceOver', 'macOS'),
      ...by(root, tool, platform),
    ]);
    expect(published('README.md', `${text}\n`, tried)).toMatchObject({ status: 0 });
  });
});

describe('what a claim needs', () => {
  const claim = (id: string) => {
    const found = CLAIMS.find((item) => item.id === id);
    if (found === undefined) throw new Error(`no claim ${id}`);
    return found;
  };
  const failing = (root: string): Entry[] =>
    human(root).map((entry, index) =>
      index === 0 ? { ...entry, issue: 7, result: 'fail' } : entry
    );

  it('"accessible" needs every failure to be an approved gap, and WCAG allows none', () => {
    const evidence = readEvidence(recorded(failing));
    expect(claim('accessible').unsupported(evidence, [])).toEqual([
      expect.stringContaining('(#7), which is not an approved known gap'),
    ]);
    expect(claim('accessible').unsupported(evidence, [{ issue: 7, reason: 'Accepted.' }])).toEqual(
      []
    );
    expect(claim('wcag').unsupported(evidence)).toEqual([expect.stringContaining('(#7)')]);
  });

  it('"tested with a screen reader" is not met by a script, nor by a check a person skipped', () => {
    expect(claim('screen-reader').unsupported(readEvidence(recorded()))).toHaveLength(1);
    const skipped = (root: string) =>
      human(root).map((entry, index) => (index === 0 ? { ...entry, result: 'not-tested' } : entry));
    expect(claim('screen-reader').unsupported(readEvidence(recorded(skipped)))).toHaveLength(1);
    expect(claim('screen-reader').unsupported(readEvidence(recorded(human)))).toEqual([]);
  });
});
