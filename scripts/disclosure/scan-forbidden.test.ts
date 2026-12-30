// Negative controls for scripts/disclosure/scan-forbidden.mjs: the scan runs as a real process
// against a fixture tree and must fail on each planted violation and pass without it. Fixtures are
// plain directories, so the scan walks them. A planted string is assembled at run time, so this
// file holds no finding of its own when the scan reads the repository.

import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterAll, describe, expect, it } from 'vitest';

const SCRIPT = join(dirname(fileURLToPath(import.meta.url)), 'scan-forbidden.mjs');
const scratch = mkdtempSync(join(tmpdir(), 'statebloom-disclosure-'));
let fixtureCount = 0;
afterAll(() => rmSync(scratch, { recursive: true, force: true }));

const HOME_PATH = ['', 'Users', 'acme', 'project'].join('/');
const VOLUME_PATH = ['', 'Volumes', 'Work', 'acme'].join('/');
const WINDOWS_PATH = ['C:', 'Users', 'acme', 'project'].join('\\');
const EMAIL = ['jane.doe', 'acme.dev'].join('@');
// Domains outside the common top-level ones, and a path as JSON or a JavaScript string writes it.
const DK_EMAIL = ['jane.doe', 'acme.dk'].join('@');
const TECH_EMAIL = ['jane.doe', 'mail.acme.tech'].join('@');
const ESCAPED_WINDOWS_PATH = ['C:', 'Users', 'acme', 'project'].join(String.raw`\\`);
const FOREIGN_LINK = ['https://github.com', 'acme', 'widgets', 'issues', '12'].join('/');
const FOREIGN_PR = ['https://github.com', 'acme', 'widgets', 'pull', '3'].join('/');
const FOREIGN_SHORT = ['acme/widgets', '12'].join('#');
const OWN_LINK = ['https://github.com', 'statebloom', 'statebloom', 'issues', '12'].join('/');
const OWN_SHORT = ['statebloom/statebloom', '12'].join('#');
const PRIVATE_SOURCE = 'acme_(?:secret)';
const PRIVATE_TERM = 'acme_secret';
const PATTERNS = `# private rules\n\nacme-1\t/${PRIVATE_SOURCE}/i\n`;

/** A fresh fixture root holding `files` (root-relative path => content). */
function fixture(files: Record<string, string | Buffer>): string {
  fixtureCount += 1;
  const root = join(scratch, `f${fixtureCount}`);
  mkdirSync(root, { recursive: true });
  for (const [rel, content] of Object.entries(files)) {
    mkdirSync(dirname(join(root, rel)), { recursive: true });
    writeFileSync(join(root, rel), content);
  }
  return root;
}

function scan(args: string[], patterns?: string, inActions = false) {
  const env = { ...process.env };
  delete env.FORBIDDEN_PATTERNS;
  if (patterns !== undefined) env.FORBIDDEN_PATTERNS = patterns;
  // This suite runs in CI too, where `--show-private` is refused.
  delete env.GITHUB_ACTIONS;
  if (inActions) env.GITHUB_ACTIONS = 'true';
  const result = spawnSync(process.execPath, [SCRIPT, ...args], { encoding: 'utf8', env });
  return { status: result.status, stdout: result.stdout, out: `${result.stdout}${result.stderr}` };
}

const CLEAN = { 'README.md': '# Widgets\n\nNothing to see.\n' };

describe('scan-forbidden built-in rules', () => {
  it('passes a clean tree', () => {
    expect(scan(['--public-only', fixture(CLEAN)]).status).toBe(0);
  });

  it.each([
    ['local-path', `cd ${HOME_PATH}`],
    ['local-path', `mount ${VOLUME_PATH}`],
    ['local-path', `dir ${WINDOWS_PATH}`],
    ['email', `Contact ${EMAIL}.`],
    ['email', `Contact ${DK_EMAIL}.`],
    ['email', `Contact ${TECH_EMAIL}.`],
    ['local-path', `"dir": "${ESCAPED_WINDOWS_PATH}"`],
    ['foreign-issue', `See ${FOREIGN_LINK}.`],
    ['foreign-issue', `See ${FOREIGN_PR}.`],
    ['foreign-issue', `Tracked in ${FOREIGN_SHORT}.`],
  ])('reports [%s] in %j', (rule, line) => {
    const result = scan(['--public-only', fixture({ ...CLEAN, 'docs/a.md': `one\n${line}\n` })]);
    expect(result.status).toBe(1);
    expect(result.stdout).toBe(`docs/a.md:2: [${rule}] ${line}\n`);
  });

  it.each([
    ['the documented home', 'cd /home/me/project'],
    [
      'the documented home at the end of a sentence',
      `Write it under ${['/home', 'me.'].join('/')}`,
    ],
    ['a reserved .example host', `Open ${['https://user:secret', 'evil.example/x'].join('@')}`],
    ['an image at a pixel density', `<img src="${['icon', '2x.png'].join('@')}">`],
    ['a reserved example address', 'Mail jane@example.com, jo@example.org or x@example.test.'],
    ['the SSH transport user', 'git clone git@github.com:statebloom/statebloom.git'],
    ['a package version', 'npm i vite@8.3.7 @statebloom/view@0.1.0'],
    ['this repository', `See ${OWN_LINK} and ${OWN_SHORT}.`],
  ])('passes %s', (_name, line) => {
    expect(scan(['--public-only', fixture({ 'a.md': `${line}\n` })]).status).toBe(0);
  });

  it('trims a long line to 140 characters', () => {
    const line = `${EMAIL} ${'x'.repeat(300)}`;
    const result = scan(['--public-only', fixture({ 'a.txt': line })]);
    const text = result.stdout.trim().replace('a.txt:1: [email] ', '');
    expect(text).toHaveLength(140);
    expect(text.endsWith('…')).toBe(true);
  });

  it('skips a binary file and does not follow a symbolic link', () => {
    const root = fixture({ ...CLEAN, 'logo.bin': Buffer.from(`\0${EMAIL}`) });
    const outside = fixture({ 'leak.md': EMAIL });
    symlinkSync(join(outside, 'leak.md'), join(root, 'link.md'));
    expect(scan(['--public-only', root]).status).toBe(0);
  });

  it('skips node_modules, dist and .git in a walk', () => {
    const root = fixture({
      ...CLEAN,
      'node_modules/x/a.md': EMAIL,
      'dist/a.md': EMAIL,
      '.git/a.md': EMAIL,
    });
    expect(scan(['--public-only', root]).status).toBe(0);
  });
});

describe('scan-forbidden private rules', () => {
  const MATCHED =
    'A private rule matched. A maintainer can see where with --show-private, locally.\n';

  it('says that a private rule matched, and nothing about the match or the rules', () => {
    const one = scan([fixture({ ...CLEAN, 'src/a.ts': `x = '${PRIVATE_TERM}';\n` })], PATTERNS);
    expect(one.status).toBe(1);
    expect(one.stdout).toBe(MATCHED);
    for (const hidden of [PRIVATE_TERM, PRIVATE_SOURCE, 'acme-1', 'src/a.ts']) {
      expect(one.out).not.toContain(hidden);
    }
    // More matches, in another place, under more rules: the same output.
    const many = scan(
      [fixture({ ...CLEAN, 'b.md': `${PRIVATE_TERM}\nother_secret\n${PRIVATE_TERM}\n` })],
      `${PATTERNS}acme-2\t/other_secret/\n`
    );
    expect(many).toEqual(one);
  });

  it('still shows a built-in finding beside a private match', () => {
    const result = scan([fixture({ 'a.md': `${EMAIL}\n${PRIVATE_TERM}\n` })], PATTERNS);
    expect(result.stdout).toBe(`a.md:1: [email] ${EMAIL}\n${MATCHED}`);
    expect(result.out).toContain('1 finding(s)');
    expect(result.out).not.toContain('acme-1');
  });

  it('prints no text of a line a private rule matches too, only the place', () => {
    // The match lies past the 140 characters a printed line is trimmed to, and the rest before it.
    const line = `${HOME_PATH}/${PRIVATE_TERM} ${'x'.repeat(300)}`;
    const root = fixture({
      'a.md': `${line}\n`,
      'b.md': `${'x'.repeat(300)} ${EMAIL} ${PRIVATE_TERM}\n`,
    });
    const result = scan([root], PATTERNS);
    expect(result.status).toBe(1);
    expect(result.stdout).toBe(`a.md:1: [local-path]\nb.md:1: [email]\n${MATCHED}`);
    expect(result.out).not.toContain('acme');
  });

  it('withholds a path and an allowlist reason that a private rule matches', () => {
    const root = fixture({
      [`${PRIVATE_TERM}/a.md`]: `${EMAIL}\n`,
      'b.md': `${EMAIL}\n`,
      'scripts/disclosure/disclosure-exceptions.tsv': `b.md\temail\t${PRIVATE_TERM} asked for it\n${PRIVATE_TERM}/gone.md\temail\tgone\n`,
    });
    const result = scan([root], PATTERNS);
    expect(result.status).toBe(1);
    expect(result.stdout).toContain('<withheld>:1: [email]');
    expect(result.out).not.toContain(PRIVATE_TERM);
  });

  it('shows a private match in full with --show-private, never the pattern', () => {
    const root = fixture({ ...CLEAN, 'src/a.ts': `const x = '${PRIVATE_TERM}';\n` });
    const result = scan(['--show-private', root], PATTERNS);
    expect(result.status).toBe(1);
    expect(result.stdout).toBe(`src/a.ts:1: [acme-1] const x = '${PRIVATE_TERM}';\n`);
    expect(result.out).not.toContain(PRIVATE_SOURCE);
  });

  it('refuses --show-private in GitHub Actions and with --public-only', () => {
    const root = fixture({ 'a.md': PRIVATE_TERM });
    const inActions = scan(['--show-private', root], PATTERNS, true);
    expect(inActions.status).toBe(2);
    expect(inActions.out).not.toContain(PRIVATE_TERM);
    expect(scan(['--show-private', '--public-only', root], PATTERNS).status).toBe(2);
  });

  it('does not say how many rules there are', () => {
    const root = fixture(CLEAN);
    const one = scan([root], PATTERNS);
    expect(one.status).toBe(0);
    expect(scan([root], `${PATTERNS}acme-2\t/other_secret/\n`)).toEqual(one);
  });

  it('passes a tree without a private match', () => {
    expect(scan([fixture(CLEAN)], PATTERNS).status).toBe(0);
  });

  it('applies the built-in rules too', () => {
    expect(scan([fixture({ 'a.md': EMAIL })], PATTERNS).status).toBe(1);
  });

  it('ignores the private rules with --public-only', () => {
    const root = fixture({ 'a.md': PRIVATE_TERM });
    expect(scan(['--public-only', root], PATTERNS).status).toBe(0);
  });

  it.each([
    ['unset', undefined],
    ['empty', ''],
    ['comments alone', '# nothing yet\n\n'],
  ])('exits 2 when FORBIDDEN_PATTERNS is %s', (_name, patterns) => {
    const result = scan([fixture(CLEAN)], patterns);
    expect(result.status).toBe(2);
    expect(result.out).toContain('FORBIDDEN_PATTERNS');
  });

  it.each([
    ['a space for the tab', 'acme-2 /acme_hidden_term/'],
    ['no slashes', 'acme-2\tacme_hidden_term'],
    ['a pattern that does not compile', 'acme-2\t/(acme_hidden_term/'],
    ['an unknown flag', 'acme-2\t/acme_hidden_term/q'],
    ['a repeated id', 'acme-1\t/acme_hidden_term/'],
    ['a built-in id', 'email\t/acme_hidden_term/'],
    ['an id with a space', 'acme 2\t/acme_hidden_term/'],
  ])('exits 2 on a malformed line (%s), naming its number only', (_name, line) => {
    const result = scan([fixture(CLEAN)], `${PATTERNS}${line}\n`);
    expect(result.status).toBe(2);
    expect(result.out).toContain('FORBIDDEN_PATTERNS line 4 is malformed');
    expect(result.out).not.toContain('acme_hidden_term');
  });
});

describe('scan-forbidden allowlist', () => {
  const ALLOW = 'scripts/disclosure/disclosure-exceptions.tsv';

  it('accepts a listed finding', () => {
    const root = fixture({
      'docs/a.md': EMAIL,
      [ALLOW]: '# header\ndocs/a.md\temail\tA reason.\n',
    });
    const result = scan(['--public-only', root]);
    expect(result.status).toBe(0);
    expect(result.out).toContain('allowed: docs/a.md [email] 1 line(s): A reason.');
  });

  it('accepts a listed private finding', () => {
    const root = fixture({ 'a.md': PRIVATE_TERM, [ALLOW]: 'a.md\tacme-1\tA reason.\n' });
    const result = scan([root], PATTERNS);
    expect(result.status).toBe(0);
    expect(result.out).not.toContain('acme-1');
    expect(scan(['--show-private', root], PATTERNS).out).toContain('allowed: a.md [acme-1]');
  });

  it('still reports another rule or file', () => {
    const root = fixture({
      'a.md': `${EMAIL}\n${HOME_PATH}`,
      'b.md': EMAIL,
      [ALLOW]: 'a.md\temail\tA reason.\n',
    });
    const result = scan(['--public-only', root]);
    expect(result.status).toBe(1);
    expect(result.stdout).toBe(`a.md:2: [local-path] ${HOME_PATH}\nb.md:1: [email] ${EMAIL}\n`);
  });

  it('fails on a stale row', () => {
    const root = fixture({ ...CLEAN, [ALLOW]: '# header\na.md\temail\tA reason.\n' });
    const result = scan(['--public-only', root]);
    expect(result.status).toBe(1);
    expect(result.stdout).toContain(`${ALLOW}:2: [stale-allow] a.md [email] has no finding`);
  });

  it('fails on a stale private row when the private rules apply, and skips it without them', () => {
    const root = fixture({ ...CLEAN, [ALLOW]: 'README.md\tacme-1\tA reason.\n' });
    const result = scan([root], PATTERNS);
    expect(result.status).toBe(1);
    expect(result.stdout).toContain(`${ALLOW}: [stale-allow] a row for a private or unknown rule`);
    expect(result.out).not.toContain('acme-1');
    expect(scan(['--public-only', root]).status).toBe(0);
  });

  it('fails on a row whose rule id names no rule when the private rules apply', () => {
    const root = fixture({ ...CLEAN, [ALLOW]: 'README.md\tforein-issue\ttypo\n' });
    const result = scan([root], PATTERNS);
    expect(result.status).toBe(1);
    expect(result.stdout).toContain('[stale-allow]');
    expect(scan(['--show-private', root], PATTERNS).stdout).toContain(
      `${ALLOW}:1: [stale-allow] README.md [forein-issue] has no finding`
    );
  });

  it('says nothing about a private row under --allow-stale, stale or not', () => {
    const base = join(fixture({ 'allow.tsv': 'a.md\tacme-1\tA reason.\n' }), 'allow.tsv');
    const args = ['--allow', base, '--allow-stale'];
    const stale = scan([...args, fixture({ 'a.md': 'Nothing.\n' })], PATTERNS);
    const matching = scan([...args, fixture({ 'a.md': PRIVATE_TERM })], PATTERNS);
    expect(stale.status).toBe(0);
    expect(matching).toEqual(stale);
  });

  it.each([
    ['a missing reason', 'a.md\temail\n'],
    ['an extra field', 'a.md\temail\tA reason.\tmore\n'],
    ['a repeated row', 'a.md\temail\tOne.\na.md\temail\tTwo.\n'],
  ])('exits 2 on %s', (_name, rows) => {
    const root = fixture({ 'a.md': EMAIL, [ALLOW]: rows });
    expect(scan(['--public-only', root]).status).toBe(2);
  });

  it("ignores the tree's own allowlist when --allow names another file", () => {
    const root = fixture({ 'a.md': EMAIL, [ALLOW]: 'a.md\temail\tSelf-accepted.\n' });
    const base = join(fixture({ 'allow.tsv': '# no rows\n' }), 'allow.tsv');
    const result = scan(['--public-only', '--allow', base, root]);
    expect(result.status).toBe(1);
    expect(result.stdout).toBe(`a.md:1: [email] ${EMAIL}\n`);
  });

  it('reports a stale row without failing under --allow-stale', () => {
    const root = fixture(CLEAN);
    const base = join(fixture({ 'allow.tsv': 'a.md\temail\tA reason.\n' }), 'allow.tsv');
    const result = scan(['--public-only', '--allow', base, '--allow-stale', root]);
    expect(result.status).toBe(0);
    expect(result.out).toContain('[stale-allow] a.md [email] has no finding in this tree');
    expect(scan(['--public-only', '--allow', base, root]).status).toBe(1);
  });

  it('reads --allow instead of the default file', () => {
    const root = fixture({ 'a.md': EMAIL });
    const allow = join(fixture({ 'allow.tsv': 'a.md\temail\tA reason.\n' }), 'allow.tsv');
    expect(scan(['--public-only', '--allow', allow, root]).status).toBe(0);
    expect(scan(['--public-only', '--allow', join(root, 'none.tsv'), root]).status).toBe(2);
  });
});

describe('scan-forbidden file list and usage', () => {
  it('scans only the files --files lists, NUL- or newline-separated', () => {
    const root = fixture({ ...CLEAN, 'a.md': EMAIL });
    const list = join(scratch, `list${fixtureCount}`);
    writeFileSync(list, 'README.md\0');
    expect(scan(['--public-only', '--files', list, root]).status).toBe(0);
    writeFileSync(list, 'README.md\na.md\n');
    expect(scan(['--public-only', '--files', list, root]).status).toBe(1);
  });

  it.each([
    ['a file the tree lacks', 'README.md\nmissing.md\n'],
    ['a path outside the tree', '../outside.md\n'],
  ])('exits 2 when --files lists %s', (_name, entries) => {
    const root = fixture(CLEAN);
    const list = join(scratch, `list-bad${fixtureCount}`);
    writeFileSync(list, entries);
    expect(scan(['--public-only', '--files', list, root]).status).toBe(2);
  });

  it.each([
    ['no directory', ['--public-only']],
    ['two directories', ['--public-only', 'a', 'b']],
    ['an unknown flag', ['--public', '.']],
    ['a missing directory', ['--public-only', join(scratch, 'nowhere')]],
  ])('exits 2 on %s', (_name, args) => {
    expect(scan(args).status).toBe(2);
  });

  it('exits 2 on a tree with no text file', () => {
    expect(scan(['--public-only', fixture({ 'a.bin': Buffer.from([0, 1, 2]) })]).status).toBe(2);
  });
});
