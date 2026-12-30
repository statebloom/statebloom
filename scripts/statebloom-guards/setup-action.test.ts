// Node and pnpm are set up in one place, .github/actions/setup, so that a new pin reaches every job. The two that
// run with more rights name their own steps (action.yml says why), and have to have the same pins. The
// actions of this repository pin what they use to a commit, as the workflows do.
import { readdirSync, readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { expect, it } from 'vitest';
import { body, lineAt } from './workflow-text.ts';

const GITHUB = resolve(import.meta.dirname, '../../.github');
const ACTION = readFileSync(join(GITHUB, 'actions/setup/action.yml'), 'utf8');
const WORKFLOWS = join(GITHUB, 'workflows');
const SETUP = /\buses: ((?:actions\/setup-node|pnpm\/action-setup)@.*)/g;

const pinsIn = (text: string): string[] => [...text.matchAll(SETUP)].map(([, pin]) => pin);

it.each([
  ['setup', 2],
  ['playwright', 1],
])('the %s action pins what it uses to a commit', (name, count) => {
  const text = readFileSync(join(GITHUB, 'actions', name, 'action.yml'), 'utf8');
  const uses = [...text.matchAll(/\buses: (.*)/g)].map(([, action]) => action);
  expect(uses).toHaveLength(count);
  for (const action of uses) expect(action).toMatch(/^[\w-]+\/[\w-]+@[0-9a-f]{40} # v\d/);
});

it('only the publish job and the pull request scan set up Node themselves, with the same pins', () => {
  const allowed: string[] = [];
  const others: string[] = [];
  for (const file of readdirSync(WORKFLOWS)) {
    const text = readFileSync(join(WORKFLOWS, file), 'utf8');
    const lines = text.split('\n');
    const publish = file === 'publish.yml' ? lineAt(lines, /^publish:$/, 2) : -1;
    const own =
      file === 'disclosure-pr.yml'
        ? pinsIn(text)
        : publish === -1
          ? []
          : pinsIn(body(lines, publish).join('\n'));
    allowed.push(...own);
    const rest = pinsIn(text).length - own.length;
    if (rest > 0) others.push(`${file}: ${rest}`);
  }
  expect(others).toEqual([]);
  expect(allowed).toHaveLength(2);
  for (const pin of allowed) expect(pinsIn(ACTION)).toContain(pin);
});
