// `cn` joins class inputs with the runtime's `cx` until `@statebloom/ui/merge` registers
// tailwind-merge, so a page that renders only `badge()` does not ship tailwind-merge (~8.7 KB gzip).
import { gzipSync } from 'node:zlib';
import path from 'node:path';
import { build } from 'vite';
import { beforeEach, describe, expect, it, vi } from 'vitest';

// A string that exists in a minified tailwind-merge bundle and in nothing else this package ships.
const TW_MERGE_MARKER = 'conflictingClassGroups';

// Per-component budget, gzip bytes, of a page that imports only the component's template function
// (`import { badge } from '@statebloom/ui/badge'`), bundled from `src/<entry>.ts` with vite (rolldown,
// minified, ESM, browser, production). The element in the same module (`<sb-badge>`) must be shaken
// out of it. Measured sizes: skeleton 3,746 / badge 4,025 / card 3,953 / button 7,121 /
// dialog 22,319 (the merge entry alone: 10,624). Budget = measurement + 15 % headroom, rounded up to
// the next 100. Raise it only on purpose, and never by bundling tailwind-merge into a component
// entry. The button entry carries the check on attribute names it is given (`setCheckedAttribute`).
// The dialog entry carries that too, and what `DialogElement` and `render()` need: the refusal of
// script-executing bindings, the signals behind the message catalog's locale, and the option system
// of the declared elements (`declareElement`).
const ENTRY_BUDGET_GZIP: Record<string, number> = {
  skeleton: 4400,
  badge: 4700,
  card: 4600,
  button: 8200,
  dialog: 25_700,
};

/** The minified bundle of `src/<entry>.ts`: all of its exports, or only the one named `only`. */
async function bundle(entry: string, only?: string): Promise<string> {
  const root = path.resolve(import.meta.dirname, '..');
  // vitest runs with NODE_ENV=test, which selects dev builds of dependencies and inflates the bundle.
  const previous = process.env.NODE_ENV;
  process.env.NODE_ENV = 'production';
  const result = await build({
    configFile: false,
    mode: 'production',
    logLevel: 'silent',
    root,
    // A library build leaves this for the application's bundler, which drops the development checks.
    define: { 'process.env.NODE_ENV': '"production"' },
    plugins: [
      {
        name: 'one-export',
        enforce: 'pre',
        load: (id) =>
          id.endsWith(`/src/${entry}.ts?only`)
            ? `export { ${only} } from ${JSON.stringify(path.join(root, `src/${entry}.ts`))};`
            : undefined,
      },
    ],
    build: {
      write: false,
      minify: true,
      lib: {
        entry: path.join(root, `src/${entry}.ts${only === undefined ? '' : '?only'}`),
        formats: ['es'],
        fileName: 'out',
      },
    },
  }).finally(() => {
    process.env.NODE_ENV = previous;
  });
  const outputs = Array.isArray(result)
    ? result.flatMap((r) => ('output' in r ? r.output : []))
    : 'output' in result
      ? result.output
      : [];
  return outputs.map((o) => ('code' in o ? o.code : '')).join('');
}

describe('cn without the merge entry', () => {
  beforeEach(() => {
    vi.resetModules();
  });

  it('is a plain cx join: conflicting utilities are both kept', async () => {
    const { cn } = await import('./cn.js');
    const hidden = false as boolean;
    expect(cn('px-3 rounded', ['font-bold', hidden && 'hidden'], { 'px-6': true })).toBe(
      'px-3 rounded font-bold px-6'
    );
  });

  it('joins cx-equivalent inputs with no merger registered', async () => {
    const { cn } = await import('./cn.js');
    expect(cn('a', 'b')).toBe('a b');
    expect(cn(1, 0, 2)).toBe('1 2');
    expect(cn(['x', ['y', ['z']]])).toBe('x y z');
    expect(cn({ on: true, off: 0, also: 'yes' })).toBe('on also');
    expect(cn('base', { active: true, hidden: false }, ['gap-2', null, undefined, ''])).toBe(
      'base active gap-2'
    );
    expect(cn(false, null, undefined, '', 0)).toBe('');
    expect(cn('p-3 p-3')).toBe('p-3 p-3');
  });

  it('badge() does not need tailwind-merge to render', async () => {
    const { badgeClass } = await import('./badge.js');
    expect(badgeClass({})).toContain('inline-flex');
  });
});

describe('@statebloom/ui/merge', () => {
  beforeEach(() => {
    vi.resetModules();
  });

  it('applies the registered merger to the cx join', async () => {
    const { setClassMerger, cn } = await import('./cn.js');
    setClassMerger((classes) => classes.replace('px-3', '').trim());
    expect(cn('px-3', ['rounded', null], { bold: true, off: 0 })).toBe('rounded bold');
    expect(cn(1, 0, 'x')).toBe('1 x');
  });

  it('makes the consumer class win a Tailwind conflict, incl. package tokens', async () => {
    await import('./merge.js');
    const { cn } = await import('./cn.js');
    expect(cn('px-3 rounded', 'px-6')).toBe('rounded px-6');
    expect(
      cn(
        'shadow-raised text-2xs duration-fast ease-standard',
        'shadow-none text-xs duration-200 ease-in'
      )
    ).toBe('shadow-none text-xs duration-200 ease-in');
    expect(cn('z-overlay shadow-toast', 'z-auto shadow-overlay')).toBe('z-auto shadow-overlay');
    expect(cn('z-auto', 'z-toast')).toBe('z-toast');
    expect(cn('p-4', false, ['m-2', null], { 'p-8': true })).toBe('m-2 p-8');
  });

  it('badge() with a class override lets the consumer class win once the merge entry is loaded', async () => {
    await import('./merge.js');
    const { badgeClass } = await import('./badge.js');
    expect(badgeClass({ class: 'rounded-none' })).not.toContain('rounded-[var(--sb-radius-sm)]');
    expect(badgeClass({ class: 'rounded-none' })).toContain('rounded-none');
  });
});

describe('bundle size', () => {
  it('a bundle of badge() without the merge entry excludes tailwind-merge', async () => {
    const code = await bundle('badge');
    expect(code).not.toContain(TW_MERGE_MARKER);
    // Control: the marker is really what tailwind-merge's bundle contains.
    expect(await bundle('merge')).toContain(TW_MERGE_MARKER);
  }, 60_000);

  it.each(Object.entries(ENTRY_BUDGET_GZIP))(
    '%s entry stays within its gzip byte budget',
    async (entry, budget) => {
      const code = await bundle(entry, entry === 'dialog' ? 'openDialog' : entry);
      expect(code).not.toContain(TW_MERGE_MARKER);
      // `openDialog()` creates an `<sb-dialog>`, so that one declared element belongs to it.
      if (entry !== 'dialog') expect(code).not.toContain('observedAttributes');
      expect(gzipSync(code).length).toBeLessThanOrEqual(budget);
    },
    60_000
  );
});
