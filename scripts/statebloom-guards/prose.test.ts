// scripts/lib/prose.mjs: which text of a page counts as prose, and the `x-not-y` rule.
// The docs site prints code with `<CodeBlock code={...} />`; that code must not count toward the
// em-dash and pattern limits, as the `<pre>` it replaced did not.

import { describe, expect, it } from 'vitest';
import { baselineFrom, CONTRAST_RULES, evaluate, measure, proseOf } from '../lib/prose.mjs';

describe('proseOf an Astro page', () => {
  it('blanks a CodeBlock whose code holds a self-closing tag, an arrow, quotes and braces', () => {
    const page = [
      '<p>Before — prose.</p>',
      '<CodeBlock lang="tsx" code={`// a — comment',
      'const el = <Button label="it\'s" />;',
      'const f = (x) => ({ a: `${x}` });`} />',
      '<p>After — prose.</p>',
    ].join('\n');
    const prose = proseOf('page.astro', page);
    expect(prose.split('\n')).toHaveLength(5);
    expect(prose.match(/—/g)).toHaveLength(2);
    expect(prose).not.toContain('comment');
    expect(prose).toContain('After');
  });

  it('keeps the prose between two CodeBlocks', () => {
    const page =
      '<CodeBlock lang="ts" code={a} />\n<p>Between — text.</p>\n<CodeBlock lang="ts" code={`b — c`} />';
    const prose = proseOf('page.astro', page);
    expect(prose).toContain('Between — text.');
    expect(prose.match(/—/g)).toHaveLength(1);
  });
});

const contrastHits = (path: string, text: string, rules?: string[]) =>
  measure(path, text, rules).hits.filter((h: { rule: string }) => h.rule === 'x-not-y');

describe('the x-not-y rule', () => {
  it('rejects a rhetorical contrast even when the file has a legacy allowance', () => {
    const original = measure('README.md', 'The honest answer is yes.');
    const replacement = measure('README.md', 'Islands, not server rendering.');
    expect(evaluate([replacement], baselineFrom([original]))).toMatchObject([
      { hits: [{ rule: 'x-not-y', line: 1 }] },
    ]);
  });
  it('flags a rhetorical contrast after a comma or a dash, in Markdown and in an Astro page', () => {
    const md = 'Islands, not server rendering.\n\nThis is a suite — not a claim.\n';
    expect(contrastHits('README.md', md).map((h: { line: number }) => h.line)).toEqual([1, 3]);
    expect(contrastHits('page.astro', '<p>A suite, not a claim.</p>')).toHaveLength(1);
  });

  it('finds a contrast wrapped across two lines and reports the line it starts on', () => {
    const hits = contrastHits('README.md', 'Plain prose here,\nnot a claim.\n');
    expect(hits.map((h: { line: number }) => h.line)).toEqual([1]);
  });

  it('passes an identifier correction whose "not" side is code', () => {
    const md = 'Write `dblclick`, not `onDoubleClick`, and `${count()}`, not `${count}`.\n';
    expect(contrastHits('README.md', md)).toHaveLength(0);
    const astro = '<p>Use <code>dblclick</code>, not <code>onDoubleClick</code>.</p>';
    expect(contrastHits('page.astro', astro)).toHaveLength(0);
  });

  it('ignores a contrast inside a code block or an inline code span', () => {
    const md = '```ts\nconst a = 1; // fast, not slow\n```\n\nSee `a, not b`.\n';
    expect(contrastHits('README.md', md)).toHaveLength(0);
  });

  it('does not apply to ADRs', () => {
    const text = 'The registry is scoped, not global.\n';
    expect(contrastHits('adrs/0006-example.md', text)).toHaveLength(0);
    expect(contrastHits('guides/example.md', text)).toHaveLength(1);
  });

  it('leaves "not only X but Y" to its own rule', () => {
    const hits = measure('README.md', 'It is fast, not only cheap but small.\n').hits;
    expect(hits.map((h: { rule: string }) => h.rule)).not.toContain('x-not-y');
  });

  it('reads only the doc comments of a TypeScript source', () => {
    const ts = [
      '// a line comment, not prose',
      'const note = "a string, not prose";',
      '/**',
      ' * Resolves once, not twice.',
      ' * ```ts',
      ' * run(); // fast, not slow',
      ' * ```',
      ' */',
      'export function run() {}',
    ].join('\n');
    expect(
      contrastHits('packages/x/src/run.ts', ts, CONTRAST_RULES).map((h: { line: number }) => h.line)
    ).toEqual([4]);
  });

  const docHitLines = (lines: string[]) =>
    contrastHits('packages/x/src/run.ts', lines.join('\n'), CONTRAST_RULES).map(
      (h: { line: number }) => h.line
    );

  it('starts no doc comment inside a line comment, a block comment or a literal', () => {
    const lines = [
      '// every src/** module: fast, not slow',
      "const glob = 'src/**'; // fast, not slow",
      'const path = `${dir}/** fast, not slow`;',
      '/* /** fast, not slow */',
      '/**/',
      'const cost = 1; // fast, not slow',
      '/** Resolves once, not twice. */',
    ];
    expect(docHitLines(lines)).toEqual([7]);
  });

  it('reads all of a doc comment that follows a glob in a line comment', () => {
    const lines = [
      '// every src/** module',
      "const open = '<!--';",
      '/** Resolves once, not twice, at the --> marker. */',
    ];
    expect(docHitLines(lines)).toEqual([3]);
  });

  it('keeps doc comments after quotes in a regex, a `//` in a string and nested templates', () => {
    const lines = [
      'const quote = /[\'"`]/g; const url = "https://example.com";',
      '/** Resolves once, not twice. */',
      'const half = total / 2; const nested = `a ${`http://x ${{ b }.b}`} c`;',
      '/** Rejects once, not twice. */',
      "const strip = (s: string) => { return /'/.test(s); };",
      '/** Settles once, not twice. */',
    ];
    expect(docHitLines(lines)).toEqual([2, 4, 6]);
  });

  it('with rules given, counts neither em-dashes nor other patterns', () => {
    const m = measure('SKILL.md', 'Seamless — really. Plain, not fancy.\n', CONTRAST_RULES);
    expect(m.emDashes).toBe(0);
    expect(m.hits.map((h: { rule: string }) => h.rule)).toEqual(['x-not-y']);
  });
});
