// The guard of adrs/0048-naming.md runs as a process against a small tree. The tree passes; one change
// that breaks a rule has to fail with the rule and both ways out, and an exception has to let it through.
import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterAll, describe, expect, it } from 'vitest';

const GUARD = join(dirname(fileURLToPath(import.meta.url)), 'naming.mjs');
const DATA = 'scripts/naming-exceptions.json';
const scratch = mkdtempSync(join(tmpdir(), 'statebloom-naming-'));
let trees = 0;

afterAll(() => rmSync(scratch, { recursive: true, force: true }));

const element = (name: string, className: string) => `
  class ${className} extends HTMLElement {}
  export function define${className}(tag = resolveTag('${name}')): void {
    defineElement(tag, ${className});
  }
`;
const manifest = (tagName: string, more: object = {}) =>
  JSON.stringify({ modules: [{ declarations: [{ tagName, ...more }], path: 'src/a.ts' }] });
const exported = (name: string, subpath = '.') =>
  JSON.stringify({
    exports: { [subpath]: { types: './dist/index.d.ts' }, './tokens.css': './tokens.css' },
    name,
  });
const event = (name: string, text: string) =>
  manifest('sb-pager', { events: [{ name, type: { text } }] });

/** Follows every rule, with what a rule could take for a violation. */
const TREE: Readonly<Record<string, string>> = {
  'packages/ui/custom-elements.json': event(
    'page-change',
    'CustomEvent<PagerPageChangeDetail<Row>>'
  ),
  'packages/ui/package.json': exported('@statebloom/ui'),
  'packages/ui/src/index.ts': `
    import { createCell, type Cell } from '@statebloom/view';
    export const createDefaultCell = () => createCell();
    export const read = (cell: Cell): number => cell.value;
  `,
  'packages/ui/src/pager.ts': element('pager', 'PagerElement'),
  'packages/ui/src/pager.test.ts': 'export interface Fake { destroy(): void }',
  'packages/ui/tokens.css': '/* --old: 1; */ .a--b:hover { --sb-gap: var(--spacing); }',
  'packages/view/custom-elements.json': manifest('sb-table'),
  'packages/view/package.json': exported('@statebloom/view'),
  'packages/view/src/index.ts': `
    export interface Cell { dispose(): void; value: number }
    export declare function createCell(): Cell;
  `,
  'packages/view/src/table-element.ts': element('table', 'TableElement'),
  'packages/view/src/table.ts': 'export const flag = (on: boolean) => (on ? "--json" : "--list");',
  [DATA]: JSON.stringify({ exceptions: [], reactivePrimitives: [], tailwindKeys: [] }),
};

function run(changes: Readonly<Record<string, string>> = {}) {
  const root = join(scratch, String((trees += 1)));
  for (const [file, text] of Object.entries({ ...TREE, ...changes })) {
    mkdirSync(dirname(join(root, file)), { recursive: true });
    writeFileSync(join(root, file), text);
  }
  const { status, stderr, stdout } = spawnSync(process.execPath, [GUARD, '--root', root], {
    encoding: 'utf8',
  });
  return { out: `${stdout}${stderr}`, status };
}

const data = (lists: object) => ({
  [DATA]: JSON.stringify({ exceptions: [], reactivePrimitives: [], tailwindKeys: [], ...lists }),
});

const VIOLATIONS: ReadonlyArray<
  [what: string, rule: string, name: string, Record<string, string>]
> = [
  [
    'a file in camelCase',
    'file',
    'packages/ui/src/dataList.ts',
    { 'packages/ui/src/dataList.ts': '' },
  ],
  [
    'a property a stylesheet sets',
    'custom-property',
    '--gap',
    { 'packages/ui/tokens.css': ':root { --gap: 1px; }' },
  ],
  [
    'a property a manifest lists',
    'custom-property',
    '--gap',
    {
      'packages/view/custom-elements.json': manifest('sb-table', {
        cssProperties: [{ name: '--gap' }],
      }),
    },
  ],
  [
    'a property set through a constant of another module',
    'custom-property',
    '--gap',
    {
      'packages/view/src/gap.ts': "export const GAP = '--gap';",
      'packages/view/src/table.ts':
        "import { GAP } from './gap.js';\nexport const set = (el: HTMLElement) => el.style.setProperty(GAP, '1px');",
    },
  ],
  [
    'a property in a class string',
    'custom-property',
    '--gap',
    { 'packages/view/src/table.ts': "export const row = 'sb:[--gap:1px]';" },
  ],
  [
    'an event in camelCase',
    'event',
    'sb-pager pageChange',
    { 'packages/ui/custom-elements.json': event('pageChange', 'CustomEvent') },
  ],
  [
    'a detail type without its event',
    'event',
    'sb-pager page-change',
    { 'packages/ui/custom-elements.json': event('page-change', 'CustomEvent<PagerDetail>') },
  ],
  [
    'an interface with `destroy`',
    'destroy',
    'TableHandle',
    { 'packages/view/src/table.ts': 'export interface TableHandle { destroy(): void }' },
  ],
  [
    'a module subpath with its extension',
    'subpath',
    '@statebloom/ui/preset.js',
    { 'packages/ui/package.json': exported('@statebloom/ui', './preset.js') },
  ],
  [
    'an element module with another name',
    'element-module',
    'packages/ui/src/pages.ts',
    { 'packages/ui/src/pages.ts': element('page-list', 'PageListElement') },
  ],
  [
    'an element module with a suffix it does not need',
    'element-module',
    'packages/ui/src/page-list-element.ts',
    { 'packages/ui/src/page-list-element.ts': element('page-list', 'PageListElement') },
  ],
  [
    'a factory without its verb, whose type comes from another package',
    'create',
    'defaultCell',
    {
      'packages/ui/src/index.ts':
        "import { createCell } from '@statebloom/view';\nexport const defaultCell = async () => createCell();",
    },
  ],
];

describe('check:naming', () => {
  it('passes a tree that follows the rules', () => {
    const result = run();
    expect(result.out).toContain('OK naming');
    expect(result.status).toBe(0);
  });

  it.each(VIOLATIONS)('fails %s, and passes it as an exception', (_, rule, name, change) => {
    const failed = run(change);
    expect(failed.status, failed.out).toBe(1);
    expect(failed.out.match(/^ {2}- /gm)).toHaveLength(1);
    expect(failed.out).toContain(`[${rule}]`);
    expect(failed.out).toContain(`Rename it, or add \`${name}\` with a reason to ${DATA}`);

    const excused = run({
      ...change,
      ...data({ exceptions: [{ names: [name], reason: 'Why.', rule }] }),
    });
    expect(excused.status, excused.out).toBe(0);
  });

  it('takes a Tailwind namespace and a reactive primitive from their lists', () => {
    const result = run({
      'packages/ui/tokens.css': '@theme { --color-surface: red; }',
      'packages/view/src/cell.ts':
        "import type { Cell } from './index.js';\nexport declare function cell(): Cell;",
      ...data({
        reactivePrimitives: [{ name: 'cell', reason: 'Why.' }],
        tailwindKeys: [{ name: '--color-*', reason: 'Why.' }],
      }),
    });
    expect(result.status, result.out).toBe(0);
  });

  it.each([
    [
      'matches nothing',
      { exceptions: [{ names: ['Gone'], reason: 'Why.', rule: 'destroy' }] },
      '`Gone` in exceptions matches nothing',
    ],
    [
      'is a namespace nothing uses',
      { tailwindKeys: [{ name: '--color-*', reason: 'Why.' }] },
      '`--color-*` in tailwindKeys matches nothing',
    ],
    [
      'names no rule',
      { exceptions: [{ names: ['Gone'], reason: 'Why.', rule: 'destory' }] },
      '`destory` is no rule',
    ],
  ])('fails an entry that %s', (_, lists, message) => {
    const result = run(data(lists));
    expect(result.status).toBe(1);
    expect(result.out).toContain(message);
  });

  it('fails an exception without a reason', () => {
    const result = run({
      'packages/ui/src/dataList.ts': '',
      ...data({
        exceptions: [{ names: ['packages/ui/src/dataList.ts'], reason: ' ', rule: 'file' }],
      }),
    });
    expect(result.status).toBe(1);
    expect(result.out).toContain('needs a `reason`');
  });
});
