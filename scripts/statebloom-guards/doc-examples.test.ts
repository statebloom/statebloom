// scripts/check-doc-examples.mjs: a utility class a shipped doc shows must compile against the
// shipped tokens. The cases plant the real mistakes (`bg-success`, `bg-accent/10`) and pass the
// spelling the tokens bridge, then the rule that must hold for this repository's own docs.

import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterAll, describe, expect, it } from 'vitest';
import { checkDocExamples } from '../check-doc-examples.mjs';
import { exampleFromText } from '../../site/scripts/lib/doc-examples.mjs';
import { documentedClasses, isCheckedClass, utilityOf } from '../lib/statebloom-doc-examples.mjs';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '../..');
const tokens = readFileSync(join(ROOT, 'packages/ui/tokens.css'), 'utf8');
const variants = readFileSync(join(ROOT, 'packages/ui/variants.css'), 'utf8');
const layout = readFileSync(join(ROOT, 'packages/ui/layout.css'), 'utf8');
const stylesheets = [tokens, variants, layout];
const scratch = mkdtempSync(join(tmpdir(), 'statebloom-doc-examples-'));
afterAll(() => rmSync(scratch, { recursive: true, force: true }));

describe('documentedClasses', () => {
  it('reads class values and single-class inline spans, once per class', () => {
    const doc = [
      'Use `bg-success-strong` and `bg-success-strong` again.',
      '```ts',
      'html`<li class="px-2 data-[selected]:bg-accent-soft ${extra}">x</li>`;',
      "button({ class: 'ring-1 ring-accent-strong' });",
      '```',
    ].join('\n');
    expect(documentedClasses(doc)).toEqual([
      { cls: 'bg-success-strong', line: 1 },
      { cls: 'data-[selected]:bg-accent-soft', line: 3 },
      { cls: 'ring-accent-strong', line: 4 },
    ]);
  });

  it('skips CSS properties, token names, file names and sentences', () => {
    const doc =
      'The `border-style` and `outline-width` properties, the token `accent-soft`, `text-direction.ts`, and `bg-success is wrong`.';
    expect(documentedClasses(doc, new Set(['accent-soft']))).toEqual([]);
  });

  it('finds the utility after the last variant, brackets included', () => {
    expect(utilityOf('data-[state=checked]:hover:bg-accent-soft')).toBe('bg-accent-soft');
    expect(utilityOf('[&:hover]:bg-x')).toBe('bg-x');
    expect(isCheckedClass('p-2')).toBe(false);
    expect(isCheckedClass('my-card')).toBe(false);
    expect(isCheckedClass('state-on:bg-surface')).toBe(true);
  });
});

describe('checkDocExamples', () => {
  const docs = (text: string) => new Map([['README.md', text]]);

  it('fails the classes the tokens do not bridge', async () => {
    const { missing } = await checkDocExamples({
      docs: docs('Use `bg-success` and class="data-[selected]:bg-accent/10 ring-accent".'),
      stylesheets,
    });
    expect(missing.map((m: { cls: string }) => m.cls).sort()).toEqual([
      'bg-success',
      'data-[selected]:bg-accent/10',
      'ring-accent',
    ]);
  });

  it('passes the spellings the tokens bridge, variants.css states included', async () => {
    const { missing, stale } = await checkDocExamples({
      docs: docs(
        'Use `bg-success-strong`, `text-app-fg`, `bg-danger` and class="state-on:bg-surface data-[selected]:bg-accent-soft shadow-raised z-overlay".'
      ),
      stylesheets,
    });
    expect({ missing, stale }).toEqual({ missing: [], stale: [] });
  });

  it('fails a layout class that layout.css does not have, in a class value only', async () => {
    const { missing } = await checkDocExamples({
      docs: docs('`sb-button` here, and <ul class="sb-cluster sb-colum gallery-virtual-list">.'),
      stylesheets,
    });
    expect(missing.map((m: { cls: string }) => m.cls)).toEqual(['sb-colum']);
  });

  it('lets a listed non-example through and fails the entry once it goes stale', async () => {
    const exceptions = { 'README.md': [{ class: 'bg-success', reason: 'shown as a non-example' }] };
    const shown = await checkDocExamples({
      docs: docs('`bg-success` does not exist.'),
      stylesheets,
      exceptions,
    });
    expect(shown).toEqual({ missing: [], stale: [] });

    const gone = await checkDocExamples({ docs: docs('Nothing here.'), stylesheets, exceptions });
    expect(gone.stale).toEqual([
      { path: 'README.md', cls: 'bg-success', why: 'the doc no longer shows it' },
    ]);

    const compiles = await checkDocExamples({
      docs: docs('`bg-success-strong` exists.'),
      stylesheets,
      exceptions: { 'README.md': [{ class: 'bg-success-strong', reason: 'wrong' }] },
    });
    expect(compiles.stale).toEqual([
      { path: 'README.md', cls: 'bg-success-strong', why: 'it compiles now' },
    ]);
  });
});

describe('check-doc-examples', () => {
  const run = (readme: string) => {
    const root = join(scratch, `r${Math.random().toString(36).slice(2)}`);
    mkdirSync(join(root, 'packages/ui'), { recursive: true });
    writeFileSync(join(root, 'packages/ui/tokens.css'), tokens);
    writeFileSync(join(root, 'packages/ui/variants.css'), variants);
    writeFileSync(join(root, 'packages/ui/layout.css'), layout);
    writeFileSync(join(root, 'README.md'), readme);
    const result = spawnSync(
      process.execPath,
      [join(ROOT, 'scripts/check-doc-examples.mjs'), '--root', root],
      {
        encoding: 'utf8',
      }
    );
    return { status: result.status, out: `${result.stdout}${result.stderr}` };
  };

  it('exits 1 and names the doc and class for a class that compiles to nothing', () => {
    const { status, out } = run('Use `bg-success` for a success fill.\n');
    expect(status).toBe(1);
    expect(out).toContain('README.md:1: `bg-success` compiles to no rule');
  });

  it('exits 0 for a class the tokens bridge', () => {
    expect(run('Use `bg-success-strong` for a success fill.\n').status).toBe(0);
  });
});

describe('this repository', () => {
  it('shows only classes that compile', () => {
    const result = spawnSync(process.execPath, [join(ROOT, 'scripts/check-doc-examples.mjs')], {
      encoding: 'utf8',
    });
    expect(`${result.stdout}${result.stderr}`).toContain('OK check-doc-examples');
    expect(result.status).toBe(0);
  });

  it('shows the tested translation example in the README of @statebloom/view', () => {
    const file = 'examples/devtools-demo/src/docs/translation.ts';
    const sample = exampleFromText(readFileSync(join(ROOT, file), 'utf8'), file, 'translation');
    expect(readFileSync(join(ROOT, 'packages/view/README.md'), 'utf8')).toContain(sample);
  });
});
