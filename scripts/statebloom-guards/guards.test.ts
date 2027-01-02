// Negative controls for the StateBloom guards in this directory: each guard runs as a real process
// against a fixture tree (`--root`) and must fail on a planted violation and pass without it.
// Runs in the exported StateBloom repository (`pnpm run test:guards`) and in the monorepo's scripts
// suite.

import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import {
  copyFileSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterAll, describe, expect, it } from 'vitest';
import {
  COPYRIGHT_MARKDOWN,
  COPYRIGHT_PARTS,
  LICENSE_URL,
  NOTICE_URL,
} from '../../site/scripts/lib/copyright.mjs';

const HERE = dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = resolve(HERE, '../..');
const scratch = mkdtempSync(join(tmpdir(), 'statebloom-guards-'));
let fixtureCount = 0;

afterAll(() => rmSync(scratch, { recursive: true, force: true }));

/** A fresh fixture root holding `files` (root-relative path => content). */
function fixture(files: Record<string, string>): string {
  fixtureCount += 1;
  const root = join(scratch, `f${fixtureCount}`);
  for (const [rel, content] of Object.entries(files)) {
    mkdirSync(dirname(join(root, rel)), { recursive: true });
    writeFileSync(join(root, rel), content);
  }
  mkdirSync(root, { recursive: true });
  return root;
}

function guard(name: string, args: string[], env: NodeJS.ProcessEnv = process.env) {
  const result = spawnSync(process.execPath, [join(HERE, `${name}.mjs`), ...args], {
    encoding: 'utf8',
    env,
  });
  return { status: result.status, out: `${result.stdout}${result.stderr}` };
}

describe('guard options', () => {
  it.each([
    ['an empty --root', ['--root', '']],
    ['a flag taken as the value of --root', ['--root', '--today']],
  ])('refuses %s instead of scanning another tree', (_, args) => {
    const result = guard('baseline-expiries', args);
    expect(result.out).toContain('--root');
    expect(result.status).toBe(2);
  });
});

describe('agent-guidance', () => {
  const budget = (ceiling: number, reason = 'why') => ({
    'AGENTS.md': 'é\n',
    'scripts/statebloom-guards/agent-guidance-budget.json': JSON.stringify({
      'AGENTS.md': { ceiling, reason },
    }),
  });

  it('counts bytes, and prints the size and the ceiling of a file that is over', () => {
    expect(guard('agent-guidance', ['--root', fixture(budget(3))]).status).toBe(0);
    const over = guard('agent-guidance', ['--root', fixture(budget(2))]);
    expect(over.status).toBe(1);
    expect(over.out).toContain('AGENTS.md: 3 bytes, ceiling 2, 1 over');
  });

  it('does not pass without a reason, or without the file', () => {
    expect(guard('agent-guidance', ['--root', fixture(budget(3, ''))]).status).toBe(2);
    const { 'AGENTS.md': _, ...noFile } = budget(3);
    expect(guard('agent-guidance', ['--root', fixture(noFile)]).status).toBe(2);
  });
});

describe('removed-exports', () => {
  const entry =
    '**Breaking:** Renamed export: `createCell` from `@statebloom/view` to `signal` from\n  `@statebloom/view`. Migration: call `signal`\n  with the value.';
  const changelog = `# @statebloom/view\n\n## 0.2.0\n\n### Minor Changes\n\n- abc1234: ${entry}\n\n## 0.1.0\n\nFirst.\n`;
  const row = {
    name: 'createCell',
    importPath: '@statebloom/view',
    version: '0.2.0',
    replacement: { name: 'signal', importPath: '@statebloom/view' },
    migration: 'call `signal` with the value.',
  };
  const tree = (rows: object[], files: Record<string, string>) =>
    fixture({
      'packages/view/package.json': '{"name":"@statebloom/view","version":"0.2.0"}',
      'packages/view/removed-exports.json': JSON.stringify(rows),
      '.changeset/README.md': 'Renamed export: `old` from `@statebloom/view`.',
      ...files,
    });
  const check = (rows: object[], files: Record<string, string>) =>
    guard('removed-exports', ['--root', tree(rows, files)]);
  const released = { 'packages/view/CHANGELOG.md': changelog };

  it('passes when every marked export has its row, and with an empty table', () => {
    expect(check([row], released).out).toContain('OK removed-exports');
    expect(check([], {}).status).toBe(0);
  });

  it.each([
    ['no row', [], 'has no row'],
    ['a row of another version', [{ ...row, version: '0.3.0' }], '"version" must be "0.2.0"'],
    ['another replacement', [{ ...row, replacement: undefined }], '"replacement" must be'],
    ['another migration', [{ ...row, migration: 'Nothing.' }], '"migration" must be'],
    ['a row no entry marks', [row, { ...row, name: 'other' }], 'no changelog entry'],
  ])('fails on %s', (_, rows, message) => {
    const result = check(rows, released);
    expect(result.status, result.out).toBe(1);
    expect(result.out).toContain(message);
  });

  it('reads a pending changeset, whose version is the next one of the package', () => {
    const pending = {
      '.changeset/cell.md': `---\n'@statebloom/view': minor\n---\n\n${entry}\n`,
    };
    expect(check([], pending).out).toContain('has no row');
    expect(check([{ ...row, version: '0.3.0' }], pending).status).toBe(0);
    expect(check([row], pending).out).toContain('later than 0.2.0');
  });

  it('fails on a mark it cannot read', () => {
    const unread = changelog.replace('`createCell` from `@statebloom/view` to', 'createCell to');
    expect(check([], { 'packages/view/CHANGELOG.md': unread }).out).toContain('cannot read');
  });
});

describe('design-tokens', () => {
  // The shipped tokens.css: every named z-*/shadow-* utility is compiled against it.
  const tokensCss = readFileSync(join(REPO_ROOT, 'packages/ui/tokens.css'), 'utf8');
  const ok = {
    'packages/ui/tokens.css': tokensCss,
    'packages/ui/src/a.ts': "export const c = 'sb:bg-success-soft sb:z-overlay sb:ms-2';\n",
  };

  it('passes semantic utilities, comments that name a banned one, tag names and the icon registry', () => {
    const root = fixture({
      ...ok,
      'packages/view/src/b.ts':
        "// bg-red-500 and z-50 named in prose\nexport const CARD_DEFAULT_TAG = 'sb-card';\n",
      'packages/view/src/icon.ts': 'export const i = `<svg viewBox="0 0 24 24"></svg>`;\n',
    });
    expect(guard('design-tokens', ['--root', root]).status).toBe(0);
  });

  it('passes every layer tier and elevation token tokens.css defines, and Tailwind defaults', () => {
    const root = fixture({
      ...ok,
      'packages/view/src/b.ts': [
        "export const z = 'sb:z-base sb:z-raised sb:z-sticky sb:md:z-overlay sb:z-toast sb:z-dev sb:z-auto';",
        "export const s = 'sb:shadow-raised sb:shadow-sticky sb:shadow-overlay sb:shadow-toast';",
        "export const t = 'sb:hover:shadow-md sb:shadow-none sb:shadow-accent-strong';",
        "export const css = 'z-index: 1; box-shadow: none';",
        "export const style = { 'z-index': '1' };",
        "export const f = 'sb:drop-shadow-md sb:inset-shadow-sm';",
        '',
      ].join('\n'),
      // Test files do not ship and are not compiled into styles.css.
      'packages/view/src/b.test.ts': "export const c = 'z-foo';\n",
    });
    const result = guard('design-tokens', ['--root', root]);
    expect(result.out).toContain('OK design-tokens');
    expect(result.status).toBe(0);
  });

  it.each([
    ['a layer tier', 'sb:z-foo'],
    ['a layer tier behind a variant', 'sb:md:z-foo'],
    ['an elevation token', 'sb:shadow-foo'],
  ])('fails on %s with no theme key (%s)', (_, cls) => {
    const rel = 'packages/view/src/x.ts';
    const root = fixture({ ...ok, [rel]: `export const a = 1;\nexport const c = '${cls} p-2';\n` });
    const result = guard('design-tokens', ['--root', root]);
    expect(result.status).toBe(1);
    expect(result.out).toContain(`[design-token-theme-key] ${rel}:2`);
    expect(result.out).toContain(`: ${cls}\n`);
  });

  // Spliced in, so that this file holds no old name a rename over the repository would rewrite.
  const surface = 'surface';
  const accent = 'accent-strong';

  it.each([
    [
      'design-token-old-name',
      'site/src/pages/x.astro',
      `<style>a { color: var(--${surface}) }</style>`,
    ],
    ['design-token-old-name', 'examples/x/index.html', `<style>:root { --${accent}: red }</style>`],
    [
      'design-token-undefined',
      'packages/view/src/x.ts',
      "export const c = 'bg-[var(--sb-surfce)]';",
    ],
    ['design-token-undefined', 'packages/ui/src/x.ts', "export const c = 'bg-(--sb-surfce)';"],
    ['design-token-undefined', 'examples/x/src/a.ts', "style.getPropertyValue('--sb-surfce');"],
    [
      'design-token-page-name',
      'packages/devtools/src/x.ts',
      'export const c = `a { color: var(--ink, #eee) }`;',
    ],
  ])('fails on %s in %s', (id, rel, content) => {
    const result = guard('design-tokens', ['--root', fixture({ ...ok, [rel]: `${content}\n` })]);
    expect(result.status).toBe(1);
    expect(result.out).toContain(`[${id}] ${rel}:1`);
  });

  it('passes reads of declared tokens, Tailwind keys, templates and build output', () => {
    const root = fixture({
      ...ok,
      'site/src/pages/x.astro': [
        '<style>:root { --sb-own: 1px } a { width: var(--sb-own); color: var(--color-surface) }',
        'b { border-radius: var(--sb-radius-md); margin: var(--radius-sm) }</style>',
        '<!-- var(--sb-radius-*) and var(--sb-${name}) -->',
        '',
      ].join('\n'),
      'examples/x/dist/a.css': 'a { color: var(--sb-surfce) }\n',
      // A property the package sets itself, and Tailwind's and tokens.css's theme keys.
      'packages/devtools/src/x.ts':
        "el.style.setProperty('--cols', '1fr');\n" +
        'export const c = `a { grid: var(--cols); z-index: var(--z-index-dev, 1); gap: var(--spacing) }`;\n',
    });
    expect(guard('design-tokens', ['--root', root]).status).toBe(0);
  });

  it('refuses to report green with no tokens.css to compile a named z-*/shadow-* utility against', () => {
    const root = fixture({ 'packages/ui/src/a.ts': "export const c = 'z-overlay';\n" });
    expect(guard('design-tokens', ['--root', root]).status).toBe(2);
  });

  it('passes token focus widths, a coloured arbitrary ring and a non-focus outline width', () => {
    const root = fixture({
      ...ok,
      'packages/view/src/b.ts':
        "export const c = 'sb:focus-visible:ring-focus sb:focus:ring-[color:var(--sb-focus-ring)] " +
        'sb:ring-offset-2 sb:group-focus-within/sb:outline-focus ' +
        "sb:forced-colors:aria-expanded:outline-2 sb:bg-overlay';\n",
    });
    expect(guard('design-tokens', ['--root', root]).status).toBe(0);
  });

  it.each([
    'border-t-red-500',
    'border-s-white',
    'from-blue-500',
    'via-sky-300',
    'to-black',
    'shadow-black/40',
    'accent-green-600',
    'caret-rose-500',
    'ring-offset-slate-100',
  ])('fails on the raw palette colour %s', (cls) => {
    const rel = 'packages/ui/src/x.ts';
    const root = fixture({ ...ok, [rel]: `export const c = '${cls}';\n` });
    const result = guard('design-tokens', ['--root', root]);
    expect(result.out).toContain(`[design-token-palette-color] ${rel}:1`);
    expect(result.status).toBe(1);
  });

  it.each([
    ['design-token-palette-color', 'packages/view/src/x.ts', "export const c = 'bg-red-500';\n"],
    [
      'design-token-palette-color',
      'packages/view/src/x.ts',
      "export const c = 'backdrop:bg-black/40';\n",
    ],
    [
      'design-token-focus-ring-width',
      'packages/ui/src/x.ts',
      "export const c = 'focus-visible:ring-2 focus-visible:ring-focus-ring';\n",
    ],
    [
      'design-token-focus-ring-width',
      'packages/ui/src/x.ts',
      "export const c = 'group-focus-within:outline-2';\n",
    ],
    ['design-token-class-const', 'packages/view/src/x.ts', "export const BTN_PRIMARY = 'px-2';\n"],
    ['design-token-inline-svg', 'packages/ui/src/x.ts', 'export const s = `<svg>`;\n'],
    ['design-token-z-index', 'packages/ui/src/x.ts', "export const c = 'z-[100]';\n"],
    ['design-token-logical-properties', 'packages/ui/src/x.ts', "export const c = 'ml-2';\n"],
    ['design-token-class-prefix', 'packages/ui/src/x.ts', "export const c = 'px-4';\n"],
    ['design-token-class-prefix', 'packages/view/src/x.ts', 'html`<b class="flex p-2">`;\n'],
  ])('fails on a planted %s violation', (id, rel, content) => {
    const result = guard('design-tokens', ['--root', fixture({ ...ok, [rel]: content })]);
    expect(result.status).toBe(1);
    expect(result.out).toContain(`[${id}] ${rel}:1`);
  });

  it('refuses to report green on an empty tree', () => {
    expect(guard('design-tokens', ['--root', fixture({})]).status).toBe(2);
  });
});

describe('layout-animations', () => {
  /** The one declaration the guard allows, in the one file. */
  const pill = '.p::before {\n  transition-property: top, left, width, height;\n}\n';
  const ok = {
    'packages/ui/variants.css': `.a {\n  transition: opacity 150ms,\n    transform 150ms;\n  min-width: 0;\n}\n${pill}`,
    'packages/view/src/a.ts': "export const c = 'transition-[opacity] transition-[min-height]';\n",
    // `inset` as a box-shadow value, not a property; `background-size` is paint-only.
    'packages/ui/paint.css':
      '.p { transition: background-size 1s; }\n@keyframes ring {\n  to { box-shadow: inset 0 0 0 1px red; }\n}\n',
    // A composited keyframe object, and a layout one named only in a comment.
    'packages/ui/src/slide.ts':
      "// el.animate({ height: [0, 10] }) would re-run layout\nexport const run = (el: Element) =>\n  el.animate({ transform: ['none', 'scale(2)'] }, { duration: 200, easing: 'ease' });\n",
    // One frame that is the first and the last: a state held for a time.
    'packages/ui/hold.css': '@keyframes hide {\n  from,\n  to {\n    width: 1px;\n  }\n}\n',
    // Generated from the sources: not scanned.
    'packages/ui/styles.css': '.w { transition-property: width; }\n',
  };

  it('passes a layout name that is a variable, a value or a template placeholder', () => {
    const root = fixture({
      'packages/ui/src/x.ts': [
        'el.animate(height, width);',
        'animate(el, [height, 0], { duration: height });',
        'animate(el, { transform: `translateY(${height})` }, { delay: f(a, width, b) });',
        "animate(el, { opacity: [0, 1] }, { id: '{ height }' });",
        '',
      ].join('\n'),
    });
    expect(guard('layout-animations', ['--root', root]).status).toBe(0);
  });

  it('passes composited transitions and keyframes, min sizes and the generated stylesheet', () => {
    expect(guard('layout-animations', ['--root', fixture(ok)]).status).toBe(0);
  });

  it('allows the excepted declaration in its file alone, and fails once it is gone', () => {
    const copied = guard('layout-animations', [
      '--root',
      fixture({ ...ok, 'packages/ui/x.css': pill }),
    ]);
    expect(copied.status).toBe(1);
    expect(copied.out).toContain('packages/ui/x.css:2');
    const gone = guard('layout-animations', [
      '--root',
      fixture({ ...ok, 'packages/ui/variants.css': '.a { color: red; }\n' }),
    ]);
    expect(gone.status).toBe(1);
    expect(gone.out).toContain('unused layout-animation exception');
  });

  it.each([
    [
      'a multi-line transition',
      'packages/ui/x.css:2',
      '.b {\n  transition: opacity 1s,\n    width 1s;\n}\n',
    ],
    [
      'a one-line rule',
      'packages/ui/x.css:1',
      '.b { color: red; transition-property: opacity, height; }\n',
    ],
    [
      'a keyframes block',
      'packages/view/src/x.css:1',
      '@keyframes grow {\n  0% { opacity: 0; }\n  100% { height: 10px; }\n}\n',
    ],
    [
      'a single frame that is only the last',
      'packages/view/src/x.css:1',
      '@keyframes grow {\n  50%, to { height: 10px; }\n}\n',
    ],
    [
      'a Tailwind transition utility',
      'packages/ui/src/x.ts:1',
      "export const c = 'transition-[height]';\n",
    ],
    [
      'a max- size transition',
      'packages/ui/x.css:1',
      '.b { transition: max-height 200ms ease; }\n',
    ],
    [
      'a grid-template transition',
      'packages/ui/x.css:1',
      '.b { transition-property: opacity, grid-template-rows; }\n',
    ],
    [
      'a logical inset in a keyframes block',
      'packages/view/src/x.css:1',
      '@keyframes slide {\n  from { inset-inline-start: 0; }\n}\n',
    ],
    [
      'a Tailwind logical size utility',
      'packages/ui/src/x.ts:1',
      "export const c = 'transition-[opacity,inline-size]';\n",
    ],
    [
      'a camelCase key in an .animate( keyframe object',
      'packages/ui/src/x.ts:2',
      "export const run = (el: Element) =>\n  el.animate([{ maxHeight: '0px' }, { maxHeight: '10px' }], 200);\n",
    ],
    [
      'a quoted kebab-case key in an animate( call',
      'packages/view/src/x.ts:1',
      "animate(\n  el,\n  { 'block-size': ['0px', '10px'] },\n  { duration: 0.2 }\n);\n",
    ],
    [
      'shorthand keys in a keyframe object',
      'packages/ui/src/x.ts:1',
      'el.animate({ height, width }, 200);\n',
    ],
    [
      'a shorthand key in an animate( call',
      'packages/view/src/x.ts:1',
      'animate(el, { height });\n',
    ],
  ])('fails on %s animating a layout property', (_label, at, content) => {
    const result = guard('layout-animations', [
      '--root',
      fixture({ ...ok, [at.split(':')[0]!]: content }),
    ]);
    expect(result.status).toBe(1);
    expect(result.out).toContain(at);
  });
});

describe('aria-styling', () => {
  const ok = {
    'packages/ui/src/a.ts':
      "// never aria-[invalid=true]: as a style\nexport const c = 'data-[invalid]:border-danger';\nexport const a = 'aria-invalid=\"true\"';\n",
    'packages/ui/src/a.test.ts': "expect(cls).not.toContain('aria-[invalid');\n",
  };

  it('passes data-invalid styling, the aria-invalid attribute, comments and tests', () => {
    expect(guard('aria-styling', ['--root', fixture(ok)]).status).toBe(0);
  });

  it('passes the ARIA the application writes on menu items and buttons, and counts it', () => {
    const root = fixture({
      ...ok,
      'packages/ui/src/menu.ts': "export const c = 'aria-disabled:cursor-not-allowed';\n",
      'packages/ui/src/button.ts':
        "export const c = 'aria-disabled:active:translate-y-0 aria-pressed:after:border-2';\n",
      'packages/ui/styles.css':
        ".aria-pressed\\:p {\n  &[aria-pressed='true'] { top: 0; }\n}\n.d[aria-disabled='true'] { top: 0; }\n",
    });
    const result = guard('aria-styling', ['--root', root]);
    expect(result.status).toBe(0);
    expect(result.out).toContain('found 5 allowed ARIA styling use(s)');
  });

  it('passes DOM queries and ARIA written as an attribute', () => {
    const root = fixture({
      ...ok,
      'packages/view/src/b.ts': [
        'const a = root.querySelector(\'[aria-label], [aria-checked="false"]:enabled\');',
        "const b = ['[aria-expanded]', '[aria-hidden]'];",
        "const c = { 'aria-checked': 'ariaChecked' };",
        'const d = html`<i aria-expanded=${open} aria-label="a: b"></i>`;',
        '',
      ].join('\n'),
    });
    expect(guard('aria-styling', ['--root', root]).status).toBe(0);
  });

  it('passes comments that name a selector, in TypeScript and in multi-line CSS comments', () => {
    const result = guard('aria-styling', [
      '--root',
      fixture({
        ...ok,
        'packages/ui/variants.css':
          '/* never styled off [aria-invalid]\n   nor .x[aria-invalid="true"] { }\n*/\n.y { color: red; }\n',
        'packages/ui/src/b.ts':
          '/**\n * Do not write [&[aria-invalid=true]]:border-danger.\n */\nexport const b = 1;\n',
      }),
    ]);
    expect(result.status).toBe(0);
  });

  // Both spellings, in TypeScript and in the real stylesheets under `packages/ui`.
  it.each([
    ['packages/view/src/x.ts', "export const c = 'aria-[invalid=true]:border-danger';\n"],
    ['packages/ui/src/x.ts', "export const c = '[&[aria-invalid=true]]:border-danger';\n"],
    ['packages/ui/src/x.ts', "export const c = 'has-[[aria-invalid]]:ring-1';\n"],
    ['packages/ui/src/x.css', '.f[aria-invalid="true"] { outline: 1px dashed; }\n'],
    ['packages/ui/variants.css', '.f[aria-invalid="true"] { outline: 1px dashed; }\n'],
    [
      'packages/ui/tokens.css',
      ':root {\n  --x: 1;\n}\n.f[aria-invalid] { outline: 1px dashed; }\n',
    ],
    ['packages/ui/styles.css', '.f:has([aria-invalid="true"]) { outline: 1px dashed; }\n'],
    ['packages/ui/themes/catppuccin.css', '.f[aria-invalid="true"] { outline: 1px dashed; }\n'],
    ['packages/ui/variants.css', '.f { color: red; }\n/* ok */ .f[aria-invalid] { outline: 0; }\n'],
    ['packages/ui/variants.css', '*[aria-invalid] { outline: 1px dashed; }\n'],
    ['packages/ui/src/x.css', '* [aria-invalid] { outline: 1px dashed; }\n'],
    ['packages/ui/src/x.ts', '*[aria-invalid] { outline: 1px dashed; }\nexport const c = 1;\n'],
  ])('fails on aria-invalid used as a style in %s', (rel, content) => {
    const result = guard('aria-styling', ['--root', fixture({ ...ok, [rel]: content })]);
    expect(result.status).toBe(1);
    expect(result.out).toContain(`FAIL ${rel}:`);
  });

  it.each([
    'aria-expanded:p-2',
    'aria-[haspopup=menu]:p-2',
    'hover:aria-disabled:p-2',
    'group-aria-expanded:p-2',
    'group-aria-expanded/item:p-2',
    'peer-aria-[sort=ascending]:p-2',
    'has-aria-checked:p-2',
    'not-aria-selected:p-2',
    '[&[aria-current=page]]:p-2',
    "[&[aria-current='page']]:p-2",
    '[[aria-busy=true]_&]:p-2',
    'has-[[aria-checked]]:p-2',
    'group-[[aria-expanded=true]]/item:p-2',
  ])('fails on the variant %s', (cls) => {
    const rel = 'packages/view/src/x.ts';
    const root = fixture({ ...ok, [rel]: `export const a = 1;\nexport const c = \`${cls}\`;\n` });
    const result = guard('aria-styling', ['--root', root]);
    expect(result.status).toBe(1);
    expect(result.out).toContain(`FAIL ${rel}:2`);
  });

  // An exception holds for its own file and attribute, and never for aria-invalid.
  it.each([
    ['packages/ui/src/pagination.ts', "export const c = 'aria-disabled:opacity-50';\n"],
    ['packages/ui/src/menu.ts', "export const c = 'aria-expanded:p-2';\n"],
    ['packages/ui/src/menu.ts', "export const c = 'aria-pressed:p-2';\n"],
    ['packages/view/src/menu.ts', "export const c = 'aria-disabled:p-2';\n"],
    ['packages/ui/src/button.ts', "export const c = 'aria-invalid:p-2';\n"],
    ['packages/ui/styles.css', ".x { &[aria-expanded='true'] { top: 0; } }\n"],
    ['packages/ui/variants.css', ".x[aria-disabled='true'] { top: 0; }\n"],
  ])('fails outside the exceptions, in %s', (rel, content) => {
    const result = guard('aria-styling', ['--root', fixture({ ...ok, [rel]: content })]);
    expect(result.status).toBe(1);
    expect(result.out).toContain(`FAIL ${rel}:1`);
  });

  it('refuses to report green on an empty tree', () => {
    expect(guard('aria-styling', ['--root', fixture({})]).status).toBe(2);
  });
});

describe('built-in-text', () => {
  const files = {
    'packages/ui/src/a.ts': [
      "const text = messageSource({ a: { close: 'Close', more: (n) => `${n} more` } });",
      'interface A { readonly label?: string }',
      "type Tone = 'Calm' | 'Loud';",
      "if (event.key === 'Enter' || event.key !== 'Home') throw new Error('Nothing to do.');",
      "switch (event.key) { case 'End': break; }",
      "const next = rtl ? 'ArrowLeft' : 'ArrowRight';",
      'const boxClass = `flex ${size} items-center gap-2`;',
      "const field = root.querySelector('input, textarea');",
      '// not-ui-text: key names',
      "const keys = new Set(['Home', 'End']);",
      "const tag = 'Meter'; // not-ui-text: a debugger name",
      'export const t = html`<!-- A note --><button aria-label=${label ?? text.read().close}',
      '  class="flex w-full" title=${title}>&hellip; ✕ ${icon(\'Calendar\')}</button>`;',
      '',
    ].join('\n'),
    'packages/ui/src/a.test.ts': "expect(el.textContent).toBe('Close dialog');\n",
  };

  it('passes the catalog, comparisons, key names, classes, errors, marked text and tests', () => {
    const result = guard('built-in-text', ['--root', fixture(files)]);
    expect(result.out).toContain('OK built-in-text');
    expect(result.status).toBe(0);
  });

  it('asks for every file of its developer list once one is there', () => {
    const rel = 'packages/view/src/top-level-signal-read-check.ts';
    const root = fixture({ ...files, [rel]: "export const message = 'Read it later.';\n" });
    const result = guard('built-in-text', ['--root', root]);
    expect(result.status).toBe(1);
    expect(result.out).not.toContain(`FAIL ${rel}`);
    expect(result.out).toContain('FAIL packages/view/src/help-cli.ts: is gone');
  });

  it.each([
    ['words in the markup', 1, 'export const t = html`<p>close</p>`;'],
    ['a static attribute', 1, 'export const t = html`<i aria-label="close"></i>`;'],
    ['a bound default', 2, 'export const t = html`<i\n  aria-label=${x ?? "close"}></i>`;'],
    ['a default shown as text', 1, "export const t = html`<b>${done ? 'yes' : name}</b>`;"],
    ['a default of an option', 1, "const { label = 'pages' } = options;"],
    ['a constant', 1, "const DEFAULT_EMPTY_LABEL = 'nothing';"],
    ['a formatter', 1, 'const defaultMoreLabel = (n: number) => `${n} more`;'],
    ['prose in a call', 1, "show('No matches');"],
    ['lowercase prose', 1, 'show(`${n} of ${count}`);'],
    ['a plural', 1, "show(n + (n === 1 ? 'row' : 'rows'));"],
    ['textContent', 1, "hint.textContent = 'sort';"],
    ['setAttribute', 1, "el.setAttribute('aria-label', given ?? 'close');"],
    ['an announcement', 1, "announce('saved');"],
    [
      'text after a marked statement',
      3,
      "// not-ui-text: a name\nconst a = 'Meter';\nshow('Meter');",
    ],
    ['a marker without a reason', 1, "show('Meter'); // not-ui-text"],
    ['a marker that covers nothing', 1, 'show(1); // not-ui-text: a number'],
  ])('fails on %s', (_label, line, content) => {
    const rel = 'packages/view/src/x.ts';
    const result = guard('built-in-text', ['--root', fixture({ ...files, [rel]: `${content}\n` })]);
    expect(result.out).toContain(`FAIL ${rel}:${line}: `);
    expect(result.status).toBe(1);
  });

  it('refuses to report green on an empty tree', () => {
    expect(guard('built-in-text', ['--root', fixture({})]).status).toBe(2);
  });
});

describe('inline-style-attributes', () => {
  const ok = {
    'packages/view/src/a.ts': [
      '// never style="color: red" in markup',
      "export const t = html`<div ${styleProperties({ width: '40%' })} data-style=${x}></div>`;",
      'export function f(el: HTMLElement): void {',
      '  const style = el.style;',
      "  style.setProperty('width', '40%');",
      "  el.style.left = '0';",
      '}',
      'export const q = (x: string) => `?style=${x}`;',
      "export const p = '<b> takes style=compact';",
      '/*',
      "   el.setAttribute('style', 'x')",
      '*/',
      '',
    ].join('\n'),
    'packages/ui/src/a.test.ts':
      "expect(el.getAttribute('style')).toBe('');\nhtml`<i style=\"x\"></i>`;\n",
  };

  it('passes CSSOM writes, a variable named style, comments and tests', () => {
    const result = guard('inline-style-attributes', ['--root', fixture(ok)]);
    expect(result.status).toBe(0);
    expect(result.out).toContain('OK inline-style-attributes');
  });

  it.each([
    [
      'a static style attribute',
      'packages/view/src/x.ts:1',
      'export const t = html`<ul style="position: fixed"></ul>`;\n',
    ],
    [
      'a bound style attribute',
      'packages/ui/src/x.ts:2',
      'export const t = html`<div\n  style=${`width: ${w}%`}\n></div>`;\n',
    ],
    [
      'a .style property binding',
      'packages/devtools/src/x.ts:1',
      "export const t = html`<div .style=${'left: 0'}></div>`;\n",
    ],
    ['setAttribute style', 'packages/ui/src/x.ts:1', "el.setAttribute('style', 'width: 1px');\n"],
    [
      'a wrapped setAttribute call',
      'packages/ui/src/x.ts:2',
      "// wrapped\nel.setAttribute(\n  'style',\n  `width:${x}px`\n);\n",
    ],
    [
      'an unquoted style attribute',
      'packages/view/src/x.ts:3',
      'export const t = html`\n  <div class=a\n    style=color:red></div>`;\n',
    ],
  ])('fails on %s', (_label, at, content) => {
    const result = guard('inline-style-attributes', [
      '--root',
      fixture({ ...ok, [at.split(':')[0]!]: content }),
    ]);
    expect(result.status).toBe(1);
    expect(result.out).toContain(`FAIL ${at}:`);
  });

  it('refuses to report green on an empty tree', () => {
    expect(guard('inline-style-attributes', ['--root', fixture({})]).status).toBe(2);
  });
});

describe('parse-once', () => {
  const pkg = (name: string) => JSON.stringify({ name });
  const ok = {
    'packages/view/package.json': pkg('@statebloom/view'),
    'packages/view/src/a.ts':
      'export interface A { projectId: ProjectId; workspaceId: string; // parse-once-exempt: wire boundary\n}\n',
    'packages/view/src/a.test.ts': 'const row: { workspaceId: string } = { workspaceId: "w" };\n',
    // Not a StateBloom package: out of scope.
    'packages/other/package.json': pkg('other'),
    'packages/other/src/a.ts': 'export interface B { projectId: string }\n',
  };

  it('passes branded ids, exempted wire boundaries, tests and other packages', () => {
    expect(guard('parse-once', ['--root', fixture(ok)]).status).toBe(0);
  });

  it('fails on a planted raw string id', () => {
    const rel = 'packages/view/src/b.ts';
    const result = guard('parse-once', [
      '--root',
      fixture({ ...ok, [rel]: 'export type T = { taskId: string };\n' }),
    ]);
    expect(result.status).toBe(1);
    expect(result.out).toContain(`${rel}:1`);
  });

  it.each([
    'fooId: string',
    'fooId?: string',
    'fooId?: string | undefined',
    'fooIds: string[]',
    'fooIds?: readonly string[]',
    'fooIds: ReadonlyArray<string>',
    'fooIds: Array<string>',
    'fooIds: ReadonlySet<string>',
    'FOO_ID: string',
    'FOO_ID?: string',
    'FOO_IDS: readonly string[]',
  ])('reports %s', (declaration) => {
    const rel = 'packages/view/src/b.ts';
    const source = `export type T = { ${declaration} };\n`;
    const result = guard('parse-once', ['--root', fixture({ ...ok, [rel]: source })]);
    expect(result.status).toBe(1);
    expect(result.out).toContain(`${rel}:1`);
  });
});

describe('baseline-expiries', () => {
  const header = '# ledger\n';
  const row = (fields: string[]) => `${fields.join('\t')}\n`;
  const good = [
    'invoker-commands',
    '2025-12-12',
    '2028-06-12',
    'packages/view/src/p.ts',
    'The click fallback.',
  ];
  const run = (ledger: string, today = '2026-12-13') => {
    const root = fixture({ 'packages/view/src/p.ts': 'export {};\n', 'ledger.tsv': ledger });
    return guard('baseline-expiries', [
      '--root',
      root,
      '--ledger',
      join(root, 'ledger.tsv'),
      '--today',
      today,
    ]);
  };

  it('passes an unexpired, correctly dated row and an empty ledger', () => {
    expect(run(header + row(good)).status).toBe(0);
    expect(run(header).status).toBe(0);
  });

  it.each([
    ['an expired row', row(good), '2028-06-13'],
    [
      'a mis-computed expiry',
      row([...good.slice(0, 2), '2028-07-12', ...good.slice(3)]),
      '2026-12-13',
    ],
    [
      'a missing fallback file',
      row([...good.slice(0, 3), 'packages/view/src/gone.ts', good[4]!]),
      '2026-12-13',
    ],
    ['a malformed row', row(good.slice(0, 4)), '2026-12-13'],
    ['a calendar-invalid date', row([good[0]!, '2025-02-30', ...good.slice(2)]), '2026-12-13'],
    ['a duplicate feature', row(good) + row(good), '2026-12-13'],
  ])('fails on %s', (_label, rows, today) => {
    expect(run(header + rows, today).status).toBe(1);
  });

  describe('a row naming several fallback files', () => {
    const runFiles = (files: string) => {
      const root = fixture({
        'packages/view/src/p.ts': 'export {};\n',
        'packages/view/src/q.ts': 'export {};\n',
        'ledger.tsv': header + row([...good.slice(0, 3), files, good[4]!]),
      });
      return guard('baseline-expiries', [
        '--root',
        root,
        '--ledger',
        join(root, 'ledger.tsv'),
        '--today',
        '2026-12-13',
      ]);
    };

    it('passes when every listed file exists', () => {
      const result = runFiles('packages/view/src/p.ts|packages/view/src/q.ts');
      expect(result.status).toBe(0);
    });

    it.each([
      ['the second', 'packages/view/src/p.ts|packages/view/src/gone.ts'],
      ['the first', 'packages/view/src/gone.ts|packages/view/src/q.ts'],
    ])('fails naming the missing file when %s does not exist', (_label, files) => {
      const result = runFiles(files);
      expect(result.status).toBe(1);
      expect(result.out).toContain("fallback file 'packages/view/src/gone.ts' does not exist");
      expect(result.out).not.toContain("'packages/view/src/q.ts' does not exist");
      expect(result.out).not.toContain("'packages/view/src/p.ts' does not exist");
    });
  });

  it('fails when the ledger is missing', () => {
    const root = fixture({ 'x.txt': '' });
    expect(
      guard('baseline-expiries', ['--root', root, '--ledger', join(root, 'none.tsv')]).status
    ).toBe(1);
  });
});

describe('element-registration', () => {
  const ok = {
    'packages/view/src/a.ts': "defineElement('sb-alpha', Alpha);\n",
    'packages/ui/src/b.ts': "customElements.define('sb-beta', Beta);\ndefineElement(name, Ctor);\n",
    'packages/ui/src/b.test.ts': "customElements.define('sb-beta', Beta);\n",
  };

  it('passes unique literal tags, a forwarded variable tag and test re-registrations', () => {
    const result = guard('element-registration', ['--root', fixture(ok)]);
    expect(result.out).toContain('2 registration site(s)');
    expect(result.status).toBe(0);
  });

  it.each([
    ['packages/view/src/c.ts', "defineElement('sb-alpha', AlphaForm);\n"],
    ['examples/demo/src/c.tsx', "customElements.define('sb-alpha', AlphaAgain);\n"],
  ])('fails on a tag registered twice (%s)', (rel, content) => {
    const result = guard('element-registration', ['--root', fixture({ ...ok, [rel]: content })]);
    expect(result.status).toBe(1);
    expect(result.out).toContain('tag sb-alpha registered in');
    expect(result.out).toContain(rel);
  });

  /** A module in the form of the shipped elements: the tag comes from the define function. */
  const element = (name: string, parameter: string, tag = 'tag') =>
    `export class ${name} {}\nexport function define${name}(${parameter}): void {\n  defineElement(${tag}, ${name});\n}\n`;
  const resolved = "tag = resolveTag('x')";

  it.each([
    ['a second resolveTag() default', element('Two', resolved)],
    ['a prefix template', element('Two', "prefix = 'sb'", '`${prefix}-x`')],
    ['a literal call', "customElements.define('sb-x', Two);\n"],
  ])('fails on a resolveTag() tag registered again by %s', (_, content) => {
    const root = fixture({
      'packages/ui/src/one.ts': element('One', resolved),
      'packages/view/src/two.ts': content,
    });
    const result = guard('element-registration', ['--root', root]);
    expect(result.out).toContain(
      'tag sb-x registered in: packages/ui/src/one.ts, packages/view/src/two.ts'
    );
    expect(result.status).toBe(1);
  });

  it('counts every view and ui element once, a literal tag in a define function included', () => {
    const root = fixture({
      'packages/ui/src/one.ts': element('One', resolved),
      'packages/ui/src/two.ts': element('Two', "tag = resolveTag('y')"),
      'packages/view/src/three.ts': element('Three', '', "'sb-z'"),
    });
    const result = guard('element-registration', ['--root', root]);
    expect(result.out).toContain('3 registration site(s)');
    expect(result.status).toBe(0);
  });

  it.each([
    ['two calls with options', "defineElement('x-foo', B, { force: true });\n"],
    ['one call with options and one without', "defineElement('x-foo', B);\n"],
  ])('fails on a tag registered twice by %s', (_, second) => {
    const root = fixture({ 'a.ts': `defineElement('x-foo', A, { force: true });\n${second}` });
    const result = guard('element-registration', ['--root', root]);
    expect(result.out).toContain('tag x-foo registered in: a.ts');
    expect(result.status).toBe(1);
  });
});

describe('component-names', () => {
  const manifest = (path: string, ...tags: string[]) =>
    JSON.stringify({
      modules: [{ declarations: tags.map((tagName) => ({ tagName })), path }],
    });
  const tree = (tags: string[], source = '') => ({
    'packages/ui/custom-elements.json': manifest('src/a.ts', ...tags),
    'packages/ui/src/a.ts': source,
    'packages/view/custom-elements.json': JSON.stringify({ modules: [] }),
  });
  const factory = (name: string) =>
    `export const ${name} = /* @__PURE__ */ elementFactory(El, 'x');\n`;

  it('passes a head noun, a part, one word and the listed factory exception', () => {
    const files = {
      ...tree(['sb-number-input', 'sb-select', 'sb-select-item']),
      'packages/view/custom-elements.json': manifest('src/switch.ts', 'sb-switch'),
      'packages/view/src/switch.ts': factory('switchControl'),
    };
    const result = guard('component-names', ['--root', fixture(files)]);
    expect(result.out).toContain('4 element(s) and 1 factory(ies)');
    expect(result.status).toBe(0);
  });

  it.each([
    ['a kind after its head noun', tree(['sb-input', 'sb-input-phone']), '<sb-input-phone>'],
    [
      'a part with an unlisted part word',
      tree(['sb-accordion', 'sb-accordion-header']),
      '<sb-accordion-header>',
    ],
    [
      'a factory that does not match its tag',
      tree(['sb-otp-input'], factory('codeInput')),
      'the factory `codeInput` does not match its tag',
    ],
    [
      'a hand-written factory that does not match its tag',
      tree(['sb-badge'], 'export function pill(): TemplateResult {}\n'),
      'the factory `pill` does not match its tag',
    ],
  ])('fails %s, with the rule and both ways out', (_, files, message) => {
    const result = guard('component-names', ['--root', fixture(files)]);
    expect(result.out).toContain(message);
    expect(result.out).toContain('the head noun last');
    expect(result.out).toContain('Rename it, or add');
    expect(result.status).toBe(1);
  });
});

describe('component-elements', () => {
  const manifest = (declarations: object[]) => JSON.stringify({ modules: [{ declarations }] });
  const MAP = 'site/scripts/lib/component-pages.mjs';
  const EXCLUSIONS = 'scripts/component-elements-exceptions.json';
  const ALIASES = 'scripts/component-element-aliases.json';
  const COVERAGE = 'examples/framework-interop-conformance/src/components/coverage.json';
  const demo = {
    approval: 'https://example.com/decision',
    reason: 'A demo of others.',
    section: 'demo',
  };
  const ok = {
    'examples/gallery/src/sections/demo.ts': '',
    'examples/gallery/src/sections/tabs.ts': '',
    'packages/ui/custom-elements.json': manifest([
      { events: [{ name: 'change' }], tagName: 'sb-tabs' },
      { tagName: 'sb-tab' },
    ]),
    'packages/view/custom-elements.json': manifest([]),
    [COVERAGE]: JSON.stringify({ 'sb-tabs': { events: ['change'], parts: ['sb-tab'] } }),
    [EXCLUSIONS]: JSON.stringify([demo]),
    [ALIASES]: '[]',
    [MAP]: "export const COMPONENT_MAP = { demo: {}, tabs: { elements: ['sb-tabs'] } };\n",
  };
  // A section that lists an element of another section.
  const borrowed = {
    'examples/gallery/src/sections/chart.ts': '',
    [MAP]:
      "export const COMPONENT_MAP = { chart: { elements: ['sb-tab'] }, demo: {}, tabs: { elements: ['sb-tabs'] } };\n",
  };
  const alias = { element: 'sb-tab', reason: 'The chart is drawn by it.', section: 'chart' };

  it('passes a section with an element, an approved exclusion and a covered compound', () => {
    const result = guard('component-elements', ['--root', fixture(ok)]);
    expect(result.out).toContain('2 gallery section(s) and 2 element(s)');
    expect(result.status).toBe(0);
  });

  it('passes a section whose element has another name, given its alias', () => {
    const files = { ...ok, ...borrowed, [ALIASES]: JSON.stringify([alias]) };
    const result = guard('component-elements', ['--root', fixture(files)]);
    expect(result.out).toContain('3 gallery section(s)');
    expect(result.status).toBe(0);
  });

  it.each([
    [
      'a section with no element and no exclusion',
      { 'examples/gallery/src/sections/chart.ts': '' },
      'The gallery section "chart" shows no custom element',
    ],
    [
      'a section that lists only the element of another one',
      borrowed,
      'The gallery section "chart" shows no custom element of its own',
    ],
    [
      'an alias for an element the section does not list',
      { ...borrowed, [ALIASES]: JSON.stringify([{ ...alias, element: 'sb-tabs' }]) },
      '<sb-tabs> is not a shipped element that COMPONENT_MAP',
    ],
    [
      'an alias without a reason',
      { ...borrowed, [ALIASES]: JSON.stringify([{ ...alias, reason: ' ' }]) },
      '"chart" needs a `reason`',
    ],
    [
      'an alias of a section that is gone',
      { [ALIASES]: JSON.stringify([alias]) },
      '"chart", which is no gallery section',
    ],
    [
      'an alias of a section that has an element of its name',
      { [ALIASES]: JSON.stringify([{ ...alias, section: 'tabs' }]) },
      '"tabs", which has <sb-tabs>',
    ],
    [
      'an exclusion of a section that is gone',
      { [EXCLUSIONS]: JSON.stringify([demo, { ...demo, section: 'gone' }]) },
      '"gone", which is no gallery section',
    ],
    [
      'an exclusion of a section that has an element',
      { [EXCLUSIONS]: JSON.stringify([demo, { ...demo, section: 'tabs' }]) },
      '"tabs", which has an element',
    ],
    [
      'an exclusion without an approval',
      { [EXCLUSIONS]: JSON.stringify([{ ...demo, approval: undefined }]) },
      "link to the owner's decision",
    ],
    [
      'an element with no interop case',
      { [COVERAGE]: JSON.stringify({ 'sb-tabs': { events: ['change'] } }) },
      '<sb-tab> has no interop case',
    ],
    [
      'an event no case exercises',
      { [COVERAGE]: JSON.stringify({ 'sb-tabs': { parts: ['sb-tab'] } }) },
      '<sb-tabs> declares "change"',
    ],
    [
      'a case for an element that is not shipped',
      {
        [COVERAGE]: JSON.stringify({
          'sb-old': {},
          'sb-tabs': { events: ['change'], parts: ['sb-tab'] },
        }),
      },
      '<sb-old>, which is not shipped',
    ],
  ])('fails on %s', (_, files, message) => {
    const result = guard('component-elements', ['--root', fixture({ ...ok, ...files })]);
    expect(result.status).toBe(1);
    expect(result.out).toContain(message);
  });

  it('refuses to report green when a file it reads is missing', () => {
    const files: Record<string, string> = { ...ok };
    delete files[COVERAGE];
    expect(guard('component-elements', ['--root', fixture(files)]).status).toBe(2);
  });
});

describe('docs-site-build-output', () => {
  const MIRRORS = [
    'index',
    'agents',
    'concepts',
    'tutorial',
    'tokens',
    'override-contract',
    'conformance',
    'conformance/features',
    'api/view',
    'api/store',
    'api/boundaries',
    'api/core',
    'api/observe',
    'api/router',
    'api/ui',
    'api/testing',
    'api/devtools',
    'api/vite-plugin',
  ];
  const CSP =
    "default-src 'self'; script-src 'self' 'wasm-unsafe-eval'; style-src 'self'; style-src-attr 'unsafe-inline'; img-src 'self' data:; frame-ancestors 'self'";
  const headersFile = (csp = CSP, extra = '') =>
    `/*\n  Content-Security-Policy: ${csp}\n  X-Content-Type-Options: nosniff\n  Referrer-Policy: strict-origin-when-cross-origin\n${extra}`;
  const sha256 = (text: string) => `'sha256-${createHash('sha256').update(text).digest('base64')}'`;
  // What DocsLayout.astro writes after <main>, and the line every mirror and llms file ends with.
  const FOOTER = `<footer class="site-footer"><p class="site-copyright">${COPYRIGHT_PARTS.before}<a href="${LICENSE_URL}">${COPYRIGHT_PARTS.license}</a>${COPYRIGHT_PARTS.between}<a href="${NOTICE_URL}">${COPYRIGHT_PARTS.notice}</a>${COPYRIGHT_PARTS.after}</p></footer>`;
  const MIRROR = `content\n\n${COPYRIGHT_MARKDOWN}\n`;
  const page = (body: string) =>
    `<!doctype html><html><body><a class="skip" href="#main">Skip to content</a><header><nav><a href="/">Home</a></nav></header><main id="main" tabindex="-1">${body}</main>${FOOTER}</body></html>\n`;
  const built = () =>
    Object.fromEntries(
      [
        'llms.txt',
        'llms-full.txt',
        'sitemap-index.xml',
        ...[
          ...MIRRORS,
          'api/view/anchor',
          'api/view/announcer',
          'api/view/async',
          'api/view/content-security-policy',
          'api/view/context',
          'api/view/controllers',
          'api/view/dev',
          'api/view/element',
          'api/view/forms',
          'api/view/growing-rows',
          'api/view/latency-budget',
          'api/view/messages',
          'api/view/overlays',
          'api/view/pre-upgrade',
          'api/view/primitives',
          'api/view/reorder-list',
          'api/view/reorderable-rows',
          'api/view/shadow',
          'api/view/shortcuts',
          'api/view/signals',
          'api/view/table',
          'api/view/virtual-list',
          'api/ui/forms',
        ].map((s) => `${s}.md`),
      ]
        .map((f) => [`site/dist/${f}`, MIRROR])
        .concat([
          ['site/dist/_headers', headersFile()],
          ['site/dist/index.html', page('Home')],
          ['site/dist/404.html', page('Not found')],
          // The gallery's copy, to which sync-gallery.mjs adds the footer.
          ['site/dist/gallery/index.html', `<body><main>x</main>${FOOTER}</body>`],
          ['site/dist/pagefind/pagefind.js', 'export {};\n'],
          ['site/dist/pagefind/fragment/en_a.pf_fragment', 'fragment'],
          // The mirror of the page `withPage` and the page tests add at a/index.html.
          ['site/dist/a.md', MIRROR],
        ])
    );
  const withPage = (html: string, headers = headersFile()) => ({
    ...built(),
    'site/dist/_headers': headers,
    'site/dist/a/index.html': page(html),
  });

  it('passes a complete build', () => {
    expect(guard('docs-site-build-output', ['--root', fixture(built())]).status).toBe(0);
  });

  it('passes pages with external scripts and styles, JSON data blocks and a hashed inline script', () => {
    const inline = 'document.documentElement.dataset.ready = "1";';
    const html =
      '<script type="module" src="/_astro/a.js"></script><link rel="stylesheet" href="/_astro/a.css">' +
      '<script type="application/ld+json">{"a":1}</script>' +
      `<script>${inline}</script>`;
    const headers = headersFile(
      CSP.replace("script-src 'self'", `script-src 'self' ${sha256(inline)}`)
    );
    expect(
      guard('docs-site-build-output', ['--root', fixture(withPage(html, headers))]).status
    ).toBe(0);
  });

  it('fails an inline script the policy has no hash for and prints the hash to add', () => {
    const inline = 'window.copy = () => {};';
    const result = guard('docs-site-build-output', [
      '--root',
      fixture(withPage(`<script>${inline}</script>`)),
    ]);
    expect(result.status).toBe(1);
    expect(result.out).toContain('a/index.html: an inline script is not covered');
    expect(result.out).toContain(sha256(inline));
    const edited = guard('docs-site-build-output', [
      '--root',
      fixture(
        withPage(
          `<script>${inline} </script>`,
          headersFile(CSP.replace("script-src 'self'", `script-src 'self' ${sha256(inline)}`))
        )
      ),
    ]);
    expect(edited.status).toBe(1);
  });

  // A browser ends a script or style element at these too, so what they hold must be checked.
  it.each(['</script >', '</SCRIPT\n>', '</script data-x>'])(
    'fails an uncovered inline script closed by %j',
    (end) => {
      const result = guard('docs-site-build-output', [
        '--root',
        fixture(withPage(`<script>window.copy = 1;${end}`)),
      ]);
      expect(result.status).toBe(1);
      expect(result.out).toContain('a/index.html: an inline script is not covered');
    }
  );

  it('fails an uncovered inline <style> element closed with a space', () => {
    const result = guard('docs-site-build-output', [
      '--root',
      fixture(withPage('<style>a{color:red}</style >')),
    ]);
    expect(result.status).toBe(1);
  });

  it('fails an inline <style> element unless style-src allows it, and an event-handler attribute', () => {
    const style = '<style>a{color:red}</style>';
    expect(guard('docs-site-build-output', ['--root', fixture(withPage(style))]).status).toBe(1);
    const relaxed = headersFile(
      CSP.replace("style-src 'self'", "style-src 'self' 'unsafe-inline'")
    );
    expect(
      guard('docs-site-build-output', ['--root', fixture(withPage(style, relaxed))]).status
    ).toBe(0);
    const handler = guard('docs-site-build-output', [
      '--root',
      fixture(withPage('<button onclick="go()">x</button>')),
    ]);
    expect(handler.status).toBe(1);
    expect(handler.out).toContain('event-handler attribute');
  });

  describe('bypass block', () => {
    const run = (html: string) =>
      guard('docs-site-build-output', [
        '--root',
        fixture({
          ...built(),
          'site/dist/a/index.html': html.replace('</body>', `${FOOTER}</body>`),
        }),
      ]);
    const skip = '<a class="skip" href="#main">Skip to content</a>';
    const main = '<main id="main" tabindex="-1">x</main>';

    it('passes a page whose first focusable is the skip link, with attributes in any order', () => {
      const html = `<html><body data-x="1"><a data-astro-cid-1 href='#main' class="skip">Skip</a><nav><a href="/">Home</a></nav><main tabindex=-1 id=main>x</main></body></html>`;
      expect(run(html).status).toBe(0);
    });

    it('does not check the gallery, which is its own app', () => {
      const files = {
        ...built(),
        'site/dist/gallery/index.html': `<body><main>x</main>${FOOTER}</body>`,
      };
      expect(guard('docs-site-build-output', ['--root', fixture(files)]).status).toBe(0);
    });

    it.each([
      ['has no skip link', `<body><nav><a href="/">Home</a></nav>${main}</body>`],
      ['puts a link before it', `<body><a href="/">Home</a>${skip}${main}</body>`],
      ['puts a button before it', `<body><button>Menu</button>${skip}${main}</body>`],
      ['points it at another target', `<body><a href="#content">Skip</a>${main}</body>`],
    ])('fails a page that %s', (_name, html) => {
      const result = run(html);
      expect(result.status).toBe(1);
      expect(result.out).toContain('a/index.html: the first focusable element in <body>');
    });

    it.each([
      ['has no main', `<body>${skip}<div>x</div></body>`],
      ['has a main without the id', `<body>${skip}<main tabindex="-1">x</main></body>`],
      ['has a main that cannot take focus', `<body>${skip}<main id="main">x</main></body>`],
    ])('fails a page that %s', (_name, html) => {
      const result = run(html);
      expect(result.status).toBe(1);
      expect(result.out).toContain('a/index.html: there is no `<main id="main" tabindex="-1">`');
    });

    it('fails the 404 page as well', () => {
      const files = { ...built(), 'site/dist/404.html': '<body><main>x</main></body>' };
      const result = guard('docs-site-build-output', ['--root', fixture(files)]);
      expect(result.status).toBe(1);
      expect(result.out).toContain('404.html: the first focusable element');
    });
  });

  describe('focusable code blocks', () => {
    const run = (html: string) =>
      guard('docs-site-build-output', [
        '--root',
        fixture({ ...built(), 'site/dist/a/index.html': page(html) }),
      ]);

    it('passes a page whose every <pre> has tabindex="0", whatever the attribute order', () => {
      const html = `<pre class="astro-code" tabindex="0"><code>a</code></pre><pre tabindex=0><code>b</code></pre>`;
      expect(run(html).status).toBe(0);
    });

    it.each([
      ['has no tabindex', '<pre><code>a</code></pre>'],
      ['has a tabindex that is not 0', '<pre tabindex="-1"><code>a</code></pre>'],
      ['has data-tabindex only', '<pre data-tabindex="0"><code>a</code></pre>'],
    ])('fails a page with a <pre> that %s', (_name, html) => {
      const result = run(html);
      expect(result.status).toBe(1);
      expect(result.out).toContain('a/index.html: 1 <pre> element(s) without `tabindex="0"`');
    });

    it('counts every unfocusable <pre> on the page', () => {
      const result = run(
        '<pre><code>a</code></pre><pre tabindex="0"><code>b</code></pre><pre>c</pre>'
      );
      expect(result.out).toContain('a/index.html: 2 <pre> element(s)');
    });
  });

  describe('shared code blocks', () => {
    // `a` is a hand-written page (site/src/pages/a.astro); `b` has no .astro source, as a page
    // generated from Markdown has none.
    const pageOf = (body: string) =>
      `<!doctype html><html><body><a href="#main">Skip</a><main id="main" tabindex="-1">${body}</main>${FOOTER}</body></html>\n`;
    const runPage = (body: string, page = 'a') =>
      guard('docs-site-build-output', [
        '--root',
        fixture({
          ...built(),
          'site/src/pages/a.astro': '---\n---\n',
          [`site/dist/${page}/index.html`]: pageOf(body),
          [`site/dist/${page}.md`]: MIRROR,
        }),
      ]);

    it('passes a hand-written page whose every <pre> has data-code, whatever the attribute order', () => {
      const html =
        '<pre class="astro-code" tabindex="0" data-code=""><code>a</code></pre><pre data-code tabindex="0"><code>b</code></pre>';
      expect(runPage(html).status).toBe(0);
    });

    it('passes the starter prompt, which is marked as plain text', () => {
      expect(
        runPage('<pre id="agent-prompt-text" data-plain-text tabindex="0">Read the docs.</pre>')
          .status
      ).toBe(0);
    });

    it.each([
      ['has no data-code', '<pre tabindex="0"><code>a</code></pre>'],
      ['has data-code-x only', '<pre data-code-x="" tabindex="0"><code>a</code></pre>'],
    ])('fails a hand-written page with a <pre> that %s', (_name, html) => {
      const result = runPage(html);
      expect(result.status).toBe(1);
      expect(result.out).toContain('a/index.html: 1 <pre> element(s) without `data-code`');
    });

    it('counts every bare <pre> on the page and ignores the ones that have it', () => {
      const result = runPage(
        '<pre tabindex="0">a</pre><pre data-code="" tabindex="0">b</pre><pre tabindex="0">c</pre>'
      );
      expect(result.out).toContain('a/index.html: 2 <pre> element(s) without `data-code`');
    });

    describe('code colour contrast', () => {
      const layout =
        ':root { --docs-bg: #ffffff; } @media (prefers-color-scheme: dark) { :root { --docs-bg: #0d1117; } }';
      const span = (light: string, dark: string) =>
        `<pre data-code="" tabindex="0"><code><span style="--shiki-light:${light};--shiki-dark:${dark}">x</span></code></pre>`;
      const runColours = (body: string) =>
        guard('docs-site-build-output', [
          '--root',
          fixture({
            ...built(),
            'site/src/layouts/DocsLayout.astro': layout,
            'site/dist/b/index.html': pageOf(body),
            'site/dist/b.md': MIRROR,
          }),
        ]);

      it('passes colours with 4.5:1 or more in both schemes', () => {
        expect(runColours(span('#6e7781', '#8b949e')).status).toBe(0);
      });

      it.each([
        ['light', span('#999999', '#8b949e'), 'the light code colour #999999 has 2.85:1'],
        ['dark', span('#6e7781', '#444444'), 'the dark code colour #444444 has 1.9'],
      ])('fails a %s colour under 4.5:1', (_scheme, body, message) => {
        const result = runColours(body);
        expect(result.status).toBe(1);
        expect(result.out).toContain(message);
      });
    });

    it('does not check a page that has no .astro source', () => {
      expect(runPage('<pre tabindex="0"><code>a</code></pre>', 'b').status).toBe(0);
    });

    it.each([
      ['an HTML page', 'site/dist/b/index.html', pageOf('<p>// docgen-example:start x</p>')],
      ['a Markdown mirror', 'site/dist/tutorial.md', '// docgen-example:end defineView\n'],
    ])('fails when %s contains the text docgen-example', (_name, rel, content) => {
      const result = guard('docs-site-build-output', [
        '--root',
        fixture({ ...built(), [rel]: content }),
      ]);
      expect(result.status).toBe(1);
      expect(result.out).toContain(
        `${rel.replace('site/dist/', '')}: contains the text \`docgen-example\``
      );
    });
  });

  it('fails when a security header or a CSP directive is missing or weakened', () => {
    const run = (headers: string) =>
      guard('docs-site-build-output', [
        '--root',
        fixture({ ...built(), 'site/dist/_headers': headers }),
      ]);
    expect(
      run('/*\n  X-Content-Type-Options: nosniff\n  Referrer-Policy: no-referrer\n').out
    ).toContain('no `Content-Security-Policy`');
    expect(run(headersFile().replace('  X-Content-Type-Options: nosniff\n', '')).out).toContain(
      'nosniff'
    );
    expect(run(headersFile().replace(/ {2}Referrer-Policy.*\n/, '')).out).toContain(
      'Referrer-Policy'
    );
    expect(run(headersFile(CSP.replace("; frame-ancestors 'self'", ''))).out).toContain(
      'frame-ancestors'
    );
    expect(run(headersFile(CSP.replace("default-src 'self'; ", ''))).out).toContain('default-src');
    expect(
      run(headersFile(CSP.replace("script-src 'self'", "script-src 'self' 'unsafe-inline'"))).out
    ).toContain("'unsafe-inline'");
    expect(run(headersFile(`${CSP}; ${'x'.repeat(2000)}`)).out).toContain('over 2000 characters');
    // a header under another path pattern does not count
    expect(run(headersFile().replace('/*', '/other/*')).out).toContain(
      'no `Content-Security-Policy`'
    );
  });

  it('fails when the search index is missing, has no fragment, or the policy blocks its WebAssembly', () => {
    const noEntry = built();
    delete noEntry['site/dist/pagefind/pagefind.js'];
    expect(guard('docs-site-build-output', ['--root', fixture(noEntry)]).status).toBe(1);
    const noFragment = built();
    delete noFragment['site/dist/pagefind/fragment/en_a.pf_fragment'];
    expect(guard('docs-site-build-output', ['--root', fixture(noFragment)]).status).toBe(1);
    const blocked = guard('docs-site-build-output', [
      '--root',
      fixture({
        ...built(),
        'site/dist/_headers': headersFile(CSP.replace(" 'wasm-unsafe-eval'", '')),
      }),
    ]);
    expect(blocked.status).toBe(1);
    expect(blocked.out).toContain("'wasm-unsafe-eval'");
  });

  describe('Markdown mirrors', () => {
    const run = (files: Record<string, string>) =>
      guard('docs-site-build-output', ['--root', fixture(files)]);
    const without = (files: Record<string, string>, ...paths: string[]) =>
      Object.fromEntries(Object.entries(files).filter(([path]) => !paths.includes(path)));

    it('fails a built page whose .md sibling was deleted, naming the page and the mirror', () => {
      expect(run(withPage('<p>x</p>')).status).toBe(0);
      const result = run(without(withPage('<p>x</p>'), 'site/dist/a.md'));
      expect(result.status).toBe(1);
      expect(result.out).toContain('a/index.html: no Markdown mirror at a.md');
    });

    it('fails a page whose mirror is empty', () => {
      const result = run({ ...withPage('<p>x</p>'), 'site/dist/a.md': '' });
      expect(result.status).toBe(1);
      expect(result.out).toContain('a/index.html: no Markdown mirror at a.md');
    });

    it('finds the mirror of the home page and of a nested page', () => {
      const files = {
        ...built(),
        'site/dist/index.html': page('home'),
        'site/dist/b/c/index.html': page('nested'),
        'site/dist/b/c.md': MIRROR,
      };
      expect(run(files).status).toBe(0);
      const home = run(without(files, 'site/dist/index.md'));
      expect(home.status).toBe(1);
      expect(home.out).toContain('index.html: no Markdown mirror at index.md');
      const nested = run(without(files, 'site/dist/b/c.md'));
      expect(nested.out).toContain('b/c/index.html: no Markdown mirror at b/c.md');
    });

    it('does not ask for a mirror of 404.html or of the gallery app', () => {
      const files = {
        ...built(),
        'site/dist/gallery/index.html': `<body><main>x</main>${FOOTER}</body>`,
        'site/dist/gallery/deep/index.html': '<body><main>x</main></body>',
      };
      expect(run(files).status).toBe(0);
    });
  });

  describe('copyright notice', () => {
    const run = (files: Record<string, string>) =>
      guard('docs-site-build-output', ['--root', fixture(files)]);
    const text = COPYRIGHT_PARTS.before + COPYRIGHT_PARTS.license;

    it('fails an HTML page without the notice, 404.html included, and names the page', () => {
      const bare = page('x').replace(FOOTER, '');
      const result = run({
        ...built(),
        'site/dist/a/index.html': bare,
        'site/dist/a.md': MIRROR,
        'site/dist/404.html': bare,
      });
      expect(result.status).toBe(1);
      expect(result.out).toContain('a/index.html: the footer lacks the copyright notice');
      expect(result.out).toContain('404.html: the footer lacks the copyright notice');
    });

    it('fails a page whose notice has another year or no LICENSE or NOTICE link', () => {
      const oldYear = page('x').replace(FOOTER, FOOTER.replace('2026', '2025'));
      expect(run({ ...built(), 'site/dist/index.html': oldYear }).out).toContain(
        'index.html: the footer lacks the copyright notice'
      );
      const noLinks = page('x').replace(FOOTER, FOOTER.replaceAll(/<a [^>]*>|<\/a>/g, ''));
      const result = run({ ...built(), 'site/dist/index.html': noLinks });
      expect(result.status).toBe(1);
      expect(result.out).toContain(`a link to ${LICENSE_URL}`);
      expect(result.out).toContain(`a link to ${NOTICE_URL}`);
    });

    it('reads the notice from the text of the page, not from its markup', () => {
      const hidden = page('x').replace(FOOTER, `<!-- ${text} -->`);
      expect(run({ ...built(), 'site/dist/index.html': hidden }).status).toBe(1);
      const between = page('x').replace(FOOTER, `<!-- a --!>${FOOTER}<!-- b -->`);
      expect(run({ ...built(), 'site/dist/index.html': between }).status).toBe(0);
      const split = page('x').replace(
        FOOTER,
        FOOTER.replace('Creative Stack, LLC', 'Creative Stack,\n<b>LLC</b>')
      );
      expect(run({ ...built(), 'site/dist/index.html': split }).status).toBe(0);
    });

    it.each([
      ['a Markdown mirror', 'site/dist/concepts.md', 'concepts.md'],
      ['llms.txt', 'site/dist/llms.txt', 'llms.txt'],
      ['llms-full.txt', 'site/dist/llms-full.txt', 'llms-full.txt'],
    ])('fails %s that does not end with the notice', (_name, rel, shown) => {
      const result = run({ ...built(), [rel]: 'content\n' });
      expect(result.status).toBe(1);
      expect(result.out).toContain(`${shown}: does not end with the copyright notice line`);
    });

    it('fails a mirror that carries the notice before more text', () => {
      const result = run({ ...built(), 'site/dist/concepts.md': `${MIRROR}\nmore\n` });
      expect(result.status).toBe(1);
      expect(result.out).toContain('concepts.md: does not end with the copyright notice line');
    });

    it('asks the gallery page for the notice, but not its other HTML files', () => {
      const bare = '<body><main>x</main></body>';
      const result = run({ ...built(), 'site/dist/gallery/index.html': bare });
      expect(result.status).toBe(1);
      expect(result.out).toContain('gallery/index.html: the footer lacks the copyright notice');
      expect(run({ ...built(), 'site/dist/gallery/deep/index.html': bare }).status).toBe(0);
    });
  });

  describe('internal links', () => {
    const target = page('<h2 id="install">Install</h2><p id="a&amp;b">x</p>');
    const run = (html: string, extra: Record<string, string> = {}) =>
      guard('docs-site-build-output', [
        '--root',
        fixture({
          ...built(),
          'site/dist/a/index.html': page(html),
          'site/dist/b/index.html': target,
          'site/dist/b.md': MIRROR,
          ...extra,
        }),
      ]);

    it('passes links to a page, an anchor, a file, the same page, the site URL and the gallery', () => {
      const html = [
        '<a href="/b/">b</a>',
        '<a href="/b">b without the slash</a>',
        "<a href='/b/#install'>install</a>",
        '<a href="/b/#a&amp;b">an escaped id</a>',
        '<a href="/llms.txt">llms</a>',
        '<a href="#main">top</a>',
        '<a href="https://docs.statebloom.dev/b/#install">absolute</a>',
        '<a href="/gallery/?section=button#anything">gallery</a>',
        '<a href="https://example.com/#nowhere">elsewhere</a>',
        '<a href="mailto:a@example.com">mail</a>',
      ].join('');
      expect(run(html).status).toBe(0);
    });

    it.each([
      [
        'a page that is not built',
        '<a href="/missing/">x</a>',
        'links /missing/: /missing/ is not a page or file',
      ],
      [
        'an anchor the page lacks',
        '<a href="/b/#gone">x</a>',
        'links /b/#gone: /b/ has no element with id "gone"',
      ],
      [
        'a fragment of its own page that is not there',
        '<a href="#gone">x</a>',
        'links #gone: /a/ has no element with id "gone"',
      ],
      [
        'an absolute site URL to a missing anchor',
        '<a href="https://docs.statebloom.dev/b/#gone">x</a>',
        'links https://docs.statebloom.dev/b/#gone: /b/ has no element with id "gone"',
      ],
    ])('fails %s, naming the page and the link', (_name, html, message) => {
      const result = run(html);
      expect(result.status).toBe(1);
      expect(result.out).toContain(`a/index.html: ${message}`);
    });

    it('does not read the links of the gallery app', () => {
      const result = run('<a href="/b/">b</a>', {
        'site/dist/gallery/deep/index.html': '<body><a href="/missing/">x</a></body>',
      });
      expect(result.status).toBe(0);
    });

    it('fails a shipped file whose docs-site URL names a missing page or anchor', () => {
      const guide = 'See: https://docs.statebloom.dev/b/#install.\n';
      expect(run('<p>x</p>', { 'packages/view/AGENT_GUIDE.md': guide }).status).toBe(0);
      const result = run('<p>x</p>', {
        'packages/view/AGENT_GUIDE.md': 'See: https://docs.statebloom.dev/b/#gone.\n',
        'packages/view/skills/statebloom/SKILL.md':
          '[Lists](https://docs.statebloom.dev/missing/#lists)\n',
      });
      expect(result.status).toBe(1);
      expect(result.out).toContain(
        'packages/view/AGENT_GUIDE.md: links https://docs.statebloom.dev/b/#gone: /b/ has no element with id "gone".'
      );
      expect(result.out).toContain(
        'packages/view/skills/statebloom/SKILL.md: links https://docs.statebloom.dev/missing/#lists: /missing/ is not a page or file'
      );
    });
  });

  describe('word limit and withdrawn terms', () => {
    const limited = (body: string) =>
      `<!doctype html><html><body><a href="#main">Skip</a><main id="main" tabindex="-1" data-word-limit="5">${body}</main>${FOOTER}</body></html>\n`;
    const run = (html: string) =>
      guard('docs-site-build-output', [
        '--root',
        fixture({ ...built(), 'site/dist/a/index.html': html, 'site/dist/a.md': MIRROR }),
      ]);

    it('passes a page at its word limit, not counting its code blocks', () => {
      expect(
        run(
          limited(
            '<p>one two three</p><h2>four five</h2><pre data-code tabindex="0">six seven</pre>'
          )
        ).status
      ).toBe(0);
    });

    it('fails a page over its word limit, with the count', () => {
      const result = run(limited('<p>one two three four five six</p>'));
      expect(result.status).toBe(1);
      expect(result.out).toContain(
        'a/index.html: 6 words of prose; a guide or concept page holds at most 5'
      );
    });

    it('does not limit a page without the attribute', () => {
      expect(run(page(`<p>${'word '.repeat(3000)}</p>`)).status).toBe(0);
    });

    it.each([
      ['the host app', '"host app"'],
      ['AC2 holds', '"AC2"'],
      ['see §5.2', '"§5.2"'],
    ])('fails a page whose text contains %s', (text, name) => {
      const result = run(page(`<p>${text}</p>`));
      expect(result.status).toBe(1);
      expect(result.out).toContain(`a/index.html: contains ${name}`);
    });
  });

  it('fails on a missing or empty agent-readiness file', () => {
    const missing = built();
    delete missing['site/dist/llms.txt'];
    expect(guard('docs-site-build-output', ['--root', fixture(missing)]).status).toBe(1);
    expect(
      guard('docs-site-build-output', [
        '--root',
        fixture({ ...built(), 'site/dist/api/view.md': '' }),
      ]).status
    ).toBe(1);
  });

  it('fails an API page over 5,000 words, including one an index splits into', () => {
    // A mirror ends with the copyright line, so its words count towards the limit.
    const notice = COPYRIGHT_MARKDOWN.match(/\S+/g)?.length ?? 0;
    const words = (n: number) => `${'word '.repeat(n - notice)}\n\n${COPYRIGHT_MARKDOWN}\n`;
    const atLimit = guard('docs-site-build-output', [
      '--root',
      fixture({ ...built(), 'site/dist/api/view/functions-1.md': words(5000) }),
    ]);
    expect(atLimit.status).toBe(0);
    const over = guard('docs-site-build-output', [
      '--root',
      fixture({ ...built(), 'site/dist/api/view/functions-1.md': words(5001) }),
    ]);
    expect(over.status).toBe(1);
    expect(over.out).toContain('api/view/functions-1.md: 5001 words');
  });

  it.each([
    ['tokens', 'as ADR-0041 says'],
    ['theming', 'checked by `tokens.node.test.ts`'],
    ['overrides', 'see packages/ui/README.md'],
    ['override-contract', 'run `pnpm check:gallery`'],
  ])('fails a maintainer note on the %s page', (slug, note) => {
    const result = guard('docs-site-build-output', [
      '--root',
      fixture({ ...built(), [`site/dist/${slug}.md`]: `${note}\n\n${COPYRIGHT_MARKDOWN}\n` }),
    ]);
    expect(result.status).toBe(1);
    expect(result.out).toContain(`${slug}.md: names`);
  });

  it('lets the override contract link the decision behind the state hooks', () => {
    const link =
      '[the decision](https://github.com/statebloom/statebloom/blob/main/adrs/0008-headless-state-exposure-styling-contract.md)';
    const result = guard('docs-site-build-output', [
      '--root',
      fixture({
        ...built(),
        'site/dist/override-contract.md': `${link}\n\n${COPYRIGHT_MARKDOWN}\n`,
      }),
    ]);
    expect(result.status).toBe(0);
  });

  it.each(['tokens', 'override-contract'])(
    'fails when the generated %s page is not in the build',
    (slug) => {
      const files = built();
      delete files[`site/dist/${slug}.md`];
      const result = guard('docs-site-build-output', ['--root', fixture(files)]);
      expect(result.status).toBe(1);
      expect(result.out).toContain(`dist/${slug}.md`);
      const empty = guard('docs-site-build-output', [
        '--root',
        fixture({ ...built(), [`site/dist/${slug}.md`]: '' }),
      ]);
      expect(empty.status).toBe(1);
    }
  );

  it('fails when the component gallery is missing or empty', () => {
    const files = built();
    delete files['site/dist/gallery/index.html'];
    const result = guard('docs-site-build-output', ['--root', fixture(files)]);
    expect(result.status).toBe(1);
    expect(result.out).toContain('dist/gallery/index.html');
    expect(
      guard('docs-site-build-output', [
        '--root',
        fixture({ ...built(), 'site/dist/gallery/index.html': '' }),
      ]).status
    ).toBe(1);
  });

  it('expects the Component Reference mirror only where its generator exists', () => {
    const root = fixture({ ...built(), 'site/scripts/gen-component-reference.mjs': '' });
    const result = guard('docs-site-build-output', ['--root', root]);
    expect(result.status).toBe(1);
    expect(result.out).toContain('dist/reference.md');
  });

  it('cannot run without a build', () => {
    expect(guard('docs-site-build-output', ['--root', fixture({})]).status).toBe(2);
  });
});

describe('site scripts', () => {
  const listScripts = (dir: string): string[] =>
    readdirSync(dir, { withFileTypes: true }).flatMap((entry) =>
      entry.isDirectory()
        ? listScripts(join(dir, entry.name))
        : entry.name.endsWith('.mjs')
          ? [join(dir, entry.name)]
          : []
    );

  it('parse: every site/scripts .mjs file passes node --check', () => {
    const files = listScripts(join(REPO_ROOT, 'site/scripts'));
    expect(files.length).toBeGreaterThan(0);
    for (const file of files) {
      const result = spawnSync(process.execPath, ['--check', file], { encoding: 'utf8' });
      expect({ file, status: result.status, err: result.stderr }).toEqual({
        file,
        status: 0,
        err: '',
      });
    }
  });
});

describe('ui-styles-drift', () => {
  it('passes the committed stylesheet and fails on planted drift', () => {
    expect(guard('ui-styles-drift', []).status).toBe(0);
    const drifted = join(scratch, 'styles.css');
    copyFileSync(join(REPO_ROOT, 'packages/ui/styles.css'), drifted);
    writeFileSync(drifted, `${readFileSync(drifted, 'utf8')}.planted-drift {\n  color: red;\n}\n`);
    const result = guard('ui-styles-drift', ['--styles', drifted]);
    expect(result.status).toBe(1);
    expect(result.out).toContain('.planted-drift');
  });
});

describe('size-budget', async () => {
  const { evaluateBudget, parseBudget, resolveExport, splitBudgetKey, suggestedBudget } =
    await import('./size-budget.mjs');
  const where = '"./view" in packages/view/size-budget.json';
  const file = 'packages/view/size-budget.json';

  it('passes under the budget, inside the slack', () => {
    expect(evaluateBudget(15_067, 15_850, where).ok).toBe(true);
  });

  it('passes exactly at the budget', () => {
    expect(evaluateBudget(15_850, 15_850, where).ok).toBe(true);
  });

  it('fails over the budget, naming the size, the budget, the difference and the entry', () => {
    const { ok, message } = evaluateBudget(15_851, 15_850, where);
    expect(ok).toBe(false);
    expect(message).toContain('15,851');
    expect(message).toContain('15,850');
    expect(message).toContain('1 over');
    expect(message).toContain(where);
  });

  it('passes at the edge of the slack and fails one byte past it', () => {
    expect(evaluateBudget(10_000, 11_000, where).ok).toBe(true);
    const far = evaluateBudget(10_000, 11_001, where);
    expect(far.ok).toBe(false);
    expect(far.message).toContain(String(suggestedBudget(10_000).toLocaleString('en-US')));
  });

  it('suggests the size plus 5%, rounded up to 50 bytes, and that value passes', () => {
    expect(suggestedBudget(15_067)).toBe(15_850);
    expect(evaluateBudget(15_067, suggestedBudget(15_067), where).ok).toBe(true);
  });

  it('reads a budget per entry point', () => {
    expect(parseBudget('{"entries": {".": 70700, "./view": 15850}}', file)).toEqual(
      new Map([
        ['.', 70_700],
        ['./view', 15_850],
      ])
    );
  });

  it.each([
    ['invalid JSON', '{'],
    ['a missing key', '{}'],
    ['the old single-entry shape', '{"entryGzipBytes": 15850}'],
    ['no entry', '{"entries": {}}'],
    ['a key that is not a subpath', '{"entries": {"view": 15850}}'],
    ['a key that names no export', '{"entries": {".#": 15850}}'],
    ['a key that names no identifier', '{"entries": {".#a b": 15850}}'],
    ['a key with an export and no subpath', '{"entries": {"#view": 15850}}'],
    ['a string', '{"entries": {"./view": "15850"}}'],
    ['a fraction', '{"entries": {"./view": 1.5}}'],
    ['zero', '{"entries": {"./view": 0}}'],
    ['a negative number', '{"entries": {"./view": -1}}'],
    ['null', 'null'],
  ])('rejects a malformed budget file: %s', (_name, text) => {
    expect(() => parseBudget(text, file)).toThrow(/size-budget\.json/);
  });

  it('splits a key into its subpath and the export it names', () => {
    expect(splitBudgetKey('./view')).toEqual({ subpath: './view', name: undefined });
    expect(splitBudgetKey('.#createSyncedStore')).toEqual({
      subpath: '.',
      name: 'createSyncedStore',
    });
  });

  it('resolves a subpath through an exact exports key or a * pattern', () => {
    const exportsMap = {
      '.': { types: './dist/index.d.ts', default: './dist/index.js' },
      './tokens.css': './tokens.css',
      './*': { types: './dist/*.d.ts', default: './dist/*.js' },
    };
    expect(resolveExport(exportsMap, '.')).toBe('./dist/index.js');
    expect(resolveExport(exportsMap, './tokens.css')).toBe('./tokens.css');
    expect(resolveExport(exportsMap, './input')).toBe('./dist/input.js');
    expect(resolveExport({ '.': './dist/index.js' }, './input')).toBeUndefined();
  });

  // Two exports, one much larger than the other: text that gzip cannot shrink to nothing.
  const bulk = Array.from({ length: 200 }, (_, i) => ((i + 1) * 2_654_435_761).toString(36));
  const storeEntry = [
    'export const small = () => 1;',
    `export const large = () => '${bulk.join('')}';`,
  ].join('\n');
  const storeBudget = '{"entries": {".#small": 1000000}}';

  // A tree with every package's budget file, measured for real.
  const budgetTree = (uiBudget: string, store = storeBudget) =>
    fixture({
      'packages/store/package.json': JSON.stringify({
        name: '@statebloom/store',
        exports: { '.': { default: './dist/index.js' } },
        sideEffects: false,
      }),
      'packages/store/dist/index.js': storeEntry,
      'packages/store/size-budget.json': store,
      'packages/view/package.json': JSON.stringify({
        name: '@statebloom/view',
        exports: { './signals': { default: './dist/signals.js' } },
      }),
      'packages/view/dist/signals.js': 'export const signal = 1;\n',
      'packages/view/size-budget.json': '{"entries": {"./signals": 1000000}}',
      'packages/ui/package.json': JSON.stringify({
        name: '@statebloom/ui',
        exports: { './*': { default: './dist/*.js' }, './styles.css': './styles.css' },
      }),
      'packages/ui/styles.css': bulk.map((name) => `.c-${name} { color: red }`).join('\n'),
      'packages/ui/dist/input.js': 'export const input = 1;\n',
      'packages/ui/size-budget.json': uiBudget,
      'packages/router/package.json': JSON.stringify({
        name: '@statebloom/router',
        exports: { '.': { default: './dist/index.js' } },
      }),
      'packages/router/dist/index.js': 'export const router = 1;\n',
      'packages/router/size-budget.json': '{"entries": {".": 1000000}}',
    });

  it('measures every budgeted entry, and fails naming the one over its budget', () => {
    const result = guard('size-budget', ['--root', budgetTree('{"entries": {"./input": 1}}')]);
    expect(result.status).toBe(1);
    expect(result.out).toContain('size-budget: @statebloom/view/signals: budget too loose');
    expect(result.out).toContain('size-budget: @statebloom/ui/input: over budget');
    expect(result.out).toContain('"./input" in packages/ui/size-budget.json');
  });

  it('measures a stylesheet, and fails when it grows past its budget', () => {
    const over = guard('size-budget', ['--root', budgetTree('{"entries": {"./styles.css": 100}}')]);
    expect(over.status).toBe(1);
    expect(over.out).toContain('size-budget: @statebloom/ui/styles.css: over budget');
    const size = Number(/styles\.css: over budget: ([\d,]+)/.exec(over.out)?.[1]?.replace(',', ''));
    const within = budgetTree(`{"entries": {"./styles.css": ${size}}}`);
    expect(guard('size-budget', ['--root', within]).out).toContain(
      `@statebloom/ui/styles.css: ${size.toLocaleString('en-US')} bytes gzip`
    );
  });

  it('measures one named export apart from the rest of its entry point', () => {
    const result = guard('size-budget', [
      '--root',
      budgetTree('{"entries": {"./input": 1}}', '{"entries": {".#small": 60, ".#large": 60}}'),
    ]);
    expect(result.out).toContain('size-budget: @statebloom/store#small: budget too loose');
    expect(result.out).toContain('size-budget: @statebloom/store#large: over budget');
    expect(result.out).toContain('".#large" in packages/store/size-budget.json');
  });

  it('cannot run on an export the entry point does not have', () => {
    const result = guard('size-budget', [
      '--root',
      budgetTree('{"entries": {"./input": 1}}', '{"entries": {".#absent": 100}}'),
    ]);
    expect(result.status).toBe(2);
    expect(result.out).toContain(
      'packages/store/size-budget.json: @statebloom/store "." has no export "absent"'
    );
  });

  it('cannot run on a budgeted subpath the package does not export', () => {
    const result = guard('size-budget', ['--root', budgetTree('{"entries": {".": 100}}')]);
    expect(result.status).toBe(2);
    expect(result.out).toContain('@statebloom/ui exports no "."');
  });

  it('cannot run without the built entry a budget names', () => {
    const root = budgetTree('{"entries": {"./input": 1}}');
    rmSync(join(root, 'packages/view/dist/signals.js'));
    const result = guard('size-budget', ['--root', root]);
    expect(result.status).toBe(2);
    expect(result.out).toContain(
      'packages/view/dist/signals.js is missing; build @statebloom/view first'
    );
  });

  it('cannot run without a package budget file', () => {
    const root = budgetTree('{"entries": {"./input": 1}}');
    rmSync(join(root, 'packages/view/size-budget.json'));
    const result = guard('size-budget', ['--root', root]);
    expect(result.status).toBe(2);
    expect(result.out).toContain('packages/view/size-budget.json is missing');
  });
});
