// @vitest-environment happy-dom
// Node only: runs the `statebloom-help` command-line tool.
// The SB201 exchange the docs print: what the counter from examples/devtools-demo throws when its
// template interpolates `${count}` instead of calling `${count()}`, and what `statebloom-help SB201`
// prints for that code. The docs agents page (site/src/pages/agents.astro) reads both outputs from the
// files under `__fixtures__/` at build time, and `node scripts/check-statebloom-generated.mjs`
// stamps them into README.md, so they are never typed by hand. This test fails when either output
// changes; rerun it with `-u` to capture the new text, then regenerate the README with
// `node scripts/check-statebloom-generated.mjs --write`.
//
// The wrong binding is written through a cast so `lit-analyzer-check` (which scans this file) stays
// quiet, as in signal-stringify-check.test.ts.
import { afterEach, expect, it } from 'vitest';
import { cleanup, freshTag, mountElement } from '@statebloom/testing';
import { html } from 'lit-html';
import { defineView } from './define-view.js';
import { runHelp } from './help-cli.js';
import { signal } from './signals.js';

afterEach(() => {
  cleanup();
  document.body.replaceChildren();
});

it('the counter with `${count}` in its template throws the captured SB201 error', async () => {
  const tag = freshTag('sb-hello-counter');
  defineView({
    tag,
    state: () => ({ count: signal(0) }),
    template: ({ count }) => html`
      <button type="button" @click=${() => count.set(count() + 1)}>
        count is ${count as unknown as string}
      </button>
    `,
  });
  let thrown: unknown;
  try {
    mountElement(document.createElement(tag));
  } catch (error) {
    thrown = error;
  }
  expect(thrown).toBeInstanceOf(Error);
  await expect(`${String(thrown)}\n`).toMatchFileSnapshot('./__fixtures__/sb201-thrown.txt');
});

it('`statebloom-help SB201` prints the captured rewrite', async () => {
  const out: string[] = [];
  const code = runHelp(['SB201'], { err: () => {}, out: (line) => out.push(line) }, undefined);
  expect(code).toBe(0);
  await expect(`${out.join('\n')}\n`).toMatchFileSnapshot('./__fixtures__/sb201-help.txt');
});
