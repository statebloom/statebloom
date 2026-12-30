// The pull request scan (.github/workflows/disclosure-pr.yml) runs only the base commit's scripts,
// and reads both allowlists from the base checkout, never from the pull request's head: a head that
// adds an allowlist row for its own finding still fails. A fork's pull request is scanned with the
// built-in rules alone and never gets the private ones. The commands are taken from the workflow
// as written and run against a fixture laid out as the job lays out its runner: `base/` (the
// checkout), `head/` (the head commit's files) and `head-files` (its file list).

import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterAll, describe, expect, it } from 'vitest';

const HERE = dirname(fileURLToPath(import.meta.url));
const WORKFLOW = resolve(HERE, '../../.github/workflows/disclosure-pr.yml');
const scratch = mkdtempSync(join(tmpdir(), 'statebloom-disclosure-pr-'));
let fixtureCount = 0;
afterAll(() => rmSync(scratch, { recursive: true, force: true }));

/** Every `run:` command of the workflow, a folded (`>-`) block joined into one line. */
function runCommands(text: string): string[] {
  const lines = text.split('\n');
  const commands: string[] = [];
  for (const [index, line] of lines.entries()) {
    const match = /^(\s*)(?:- )?run: (.*)$/.exec(line);
    if (!match) continue;
    if (match[2] !== '>-' && match[2] !== '|') {
      commands.push(match[2]);
      continue;
    }
    const block: string[] = [];
    for (const next of lines.slice(index + 1)) {
      if (next.trim() !== '' && next.length - next.trimStart().length <= match[1].length) break;
      block.push(next.trim());
    }
    commands.push(block.join(match[2] === '>-' ? ' ' : '\n'));
  }
  return commands;
}

const workflow = readFileSync(WORKFLOW, 'utf8');
const commands = runCommands(workflow);
/** The workflow's steps, as written. */
const steps = workflow.slice(workflow.indexOf('    steps:\n')).split(/^(?= {6}- )/m);
const scriptRuns = commands.filter((command) => /\bnode\s/.test(command));
const EMAIL = ['jane.doe', 'acme.dev'].join('@');

/** A runner layout: base allowlists `baseRows`, and a head whose own allowlists accept everything. */
function runnerTemp(baseRows: { allow: string; imports: string }): string {
  fixtureCount += 1;
  const temp = join(scratch, `r${fixtureCount}`);
  const files: Record<string, string> = {
    'base/scripts/disclosure/disclosure-exceptions.tsv': `# base\n${baseRows.allow}`,
    'base/scripts/disclosure/imports-exceptions.tsv': `# base\n${baseRows.imports}`,
    'head/package.json': '{ "name": "head", "private": true }\n',
    'head/docs/a.md': `Contact ${EMAIL}.\n`,
    'head/src/main.ts': "import pad from 'left-pad';\n",
    'head/scripts/disclosure/disclosure-exceptions.tsv':
      'docs/a.md\temail\tSelf-accepted by the head.\n',
    'head/scripts/disclosure/imports-exceptions.tsv': 'src/main.ts\tleft-pad\tSelf-accepted.\n',
  };
  for (const [rel, content] of Object.entries(files)) {
    mkdirSync(dirname(join(temp, rel)), { recursive: true });
    writeFileSync(join(temp, rel), content);
  }
  const listed = Object.keys(files)
    .filter((rel) => rel.startsWith('head/'))
    .map((rel) => rel.slice('head/'.length));
  writeFileSync(join(temp, 'head-files'), `${listed.join('\0')}\0`);
  return temp;
}

/** Runs a workflow command in `temp`, with this checkout's scripts standing in for base's. */
function runInRunner(command: string, temp: string) {
  const local = command.replaceAll('node base/scripts/disclosure/', `node "${HERE}/"`);
  return spawnSync('bash', ['-c', local], {
    cwd: temp,
    encoding: 'utf8',
    env: { ...process.env, RUNNER_TEMP: temp, FORBIDDEN_PATTERNS: 'acme-1\t/acme_secret/' },
  });
}

describe('disclosure-pr.yml', () => {
  it('runs the scan and the import check, and only scripts of the base checkout', () => {
    expect(
      scriptRuns.map((command) => /scripts\/disclosure\/([\w-]+\.mjs)/.exec(command)?.[1])
    ).toEqual(['scan-forbidden.mjs', 'scan-forbidden.mjs', 'check-imports.mjs']);
    for (const command of scriptRuns) {
      expect(command).toMatch(/^node base\/scripts\/disclosure\/[\w-]+\.mjs /);
      expect(command).toMatch(
        /--allow base\/scripts\/disclosure\/(?:disclosure|imports)-exceptions\.tsv /
      );
    }
  });

  it('gives the private rules to a branch of this repository only', () => {
    const HEAD = 'github.event.pull_request.head.repo.full_name';
    const scans = steps.filter((step) => step.includes('scan-forbidden.mjs'));
    expect(scans).toHaveLength(2);
    const [fork, own] = scans;
    expect(fork).toContain(`if: ${HEAD} != github.repository\n`);
    expect(fork).toContain('--public-only');
    expect(own).toContain(`if: ${HEAD} == github.repository\n`);
    expect(own).not.toContain('--public-only');
    // The secret is read once in the workflow: in the step a fork's pull request skips.
    expect(workflow.split('secrets.')).toHaveLength(2);
    expect(own).toContain('FORBIDDEN_PATTERNS: ${{ secrets.FORBIDDEN_PATTERNS }}');
  });

  it("tells a fork's scan nothing about a private rule, even with the rules in its environment", () => {
    const allow = 'docs/a.md\temail\tAccepted on main.\n';
    const clean = runInRunner(scriptRuns[0], runnerTemp({ allow, imports: '' }));
    const temp = runnerTemp({ allow, imports: '' });
    writeFileSync(join(temp, 'head/docs/a.md'), `Contact ${EMAIL}.\nacme_secret\n`);
    const matching = runInRunner(scriptRuns[0], temp);
    expect(matching.status).toBe(0);
    expect(matching.stderr).toBe(clean.stderr);
    expect(matching.stdout).toBe(clean.stdout);
    expect(runInRunner(scriptRuns[1], temp).status).toBe(1);
  });

  it.each([0, 1, 2])("fails command %i on a finding the head's own allowlist accepts", (index) => {
    const result = runInRunner(scriptRuns[index], runnerTemp({ allow: '', imports: '' }));
    expect(result.status, `${result.stdout}${result.stderr}`).toBe(1);
  });

  it.each([0, 1, 2])("passes command %i on a finding the base's allowlist accepts", (index) => {
    const temp = runnerTemp({
      allow: 'docs/a.md\temail\tAccepted on main.\n',
      imports: 'src/main.ts\tleft-pad\tAccepted on main.\n',
    });
    const result = runInRunner(scriptRuns[index], temp);
    expect(result.status, `${result.stdout}${result.stderr}`).toBe(0);
  });

  it.each([0, 1, 2])('passes command %i when the head no longer needs a base row', (index) => {
    const temp = runnerTemp({
      allow: 'docs/a.md\temail\tAccepted on main.\nREADME.md\temail\tGone in the head.\n',
      imports: 'src/main.ts\tleft-pad\tAccepted on main.\nsrc/old.ts\tx\tGone in the head.\n',
    });
    const result = runInRunner(scriptRuns[index], temp);
    expect(result.status, `${result.stdout}${result.stderr}`).toBe(0);
  });
});
