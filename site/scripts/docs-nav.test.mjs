import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { NAV, SECTIONS } from '../src/nav.mjs';
import { componentPageFiles, loadComponentSections } from './lib/component-pages.mjs';
import { conformancePageFiles } from './lib/conformance-pages.mjs';
import { flattenNav, listFiles, locate, navProblems, pageRoutes } from './lib/docs-nav.mjs';

const pagesDir = join(dirname(fileURLToPath(import.meta.url)), '..', 'src', 'pages');

// The pages `npm run gen:api`, `npm run gen:designer-docs`, `npm run gen:components` and `npm run
// gen:conformance` write into src/pages/ (gitignored), so they are absent from a fresh checkout.
// src/nav.mjs lists them; the component pages are one per gallery section, and so are the pages under
// the conformance index, which it does not list.
const GENERATED_FILES = [
  'tutorial.md',
  'tokens.md',
  'override-contract.md',
  ...componentPageFiles(loadComponentSections().sections),
  ...conformancePageFiles(loadComponentSections().sections),
];
// Listed from disk, minus what a site build leaves there, so the result is the same before and after
// one: the pages `gen:*` write, and `api/**`.
const handWritten = listFiles(pagesDir).filter(
  (file) => !/^(?:api|components|conformance)\//.test(file) && !GENERATED_FILES.includes(file)
);

describe('the docs sidebar data (src/nav.mjs)', () => {
  it('lists every page under src/pages/ and nothing without a page', () => {
    expect(navProblems(NAV, [...handWritten, ...GENERATED_FILES])).toEqual([]);
  });

  it('fails the check when a page is missing from the data', () => {
    const withoutDiagnostics = NAV.map(({ group, pages }) => ({
      group,
      pages: pages.filter((page) => page.href !== '/diagnostics/'),
    }));
    expect(navProblems(withoutDiagnostics, [...handWritten, ...GENERATED_FILES])).toEqual([
      '/diagnostics/ has a page under src/pages/ but is not in src/nav.mjs.',
    ]);
  });

  it('fails the check for a nested page that is missing, and for an entry with no page', () => {
    const files = [...handWritten, ...GENERATED_FILES];
    const withoutChild = NAV.map(({ group, pages }) => ({
      group,
      pages: pages.map((page) => ({ ...page, children: page.children?.filter((c) => c.href !== '/tokens/') })),
    }));
    expect(navProblems(withoutChild, files)).toEqual(['/tokens/ has a page under src/pages/ but is not in src/nav.mjs.']);
    expect(navProblems(NAV, handWritten)).toEqual(
      expect.arrayContaining(['/tutorial/ is in src/nav.mjs but has no page under src/pages/.'])
    );
  });

  it('reports a route listed twice', () => {
    const twice = [...NAV, { group: 'Again', pages: [{ href: '/security/', title: 'Security model' }] }];
    expect(navProblems(twice, [...handWritten, ...GENERATED_FILES])).toEqual([
      '/security/ is in src/nav.mjs more than once.',
    ]);
  });
});

describe('the component pages in the sidebar', () => {
  it('lists one page per gallery section, and fails the check for a page without an entry', () => {
    const files = [...handWritten, ...GENERATED_FILES];
    const sections = loadComponentSections().sections;
    const hrefs = flattenNav(NAV).map((page) => page.href);
    for (const section of sections) expect(hrefs).toContain(`/components/${section.id}/`);
    expect(navProblems(NAV, [...files, 'components/not-a-section.md'])).toEqual([
      '/components/not-a-section/ has a page under src/pages/ but is not in src/nav.mjs.',
    ]);
    expect(navProblems(NAV, files.filter((file) => file !== 'components/button.md'))).toEqual([
      '/components/button/ is in src/nav.mjs but has no page under src/pages/.',
    ]);
  });
});

describe('pageRoutes', () => {
  it('maps files to routes and leaves out api/**, 404, the pages under an index and other file types', () => {
    expect(
      pageRoutes(['index.astro', 'a.astro', 'b.md', 'c/index.mdx', 'api/view.md', 'api/view/forms.md', '404.astro', 'notes.txt'])
    ).toEqual(['/', '/a/', '/b/', '/c/']);
    expect(pageRoutes(['conformance/index.md', 'conformance/menu.md'])).toEqual(['/conformance/']);
  });
});

describe('locate', () => {
  it('marks the exact page as current and gives its neighbours in sidebar order', () => {
    const where = locate(NAV, SECTIONS, '/getting-started');
    expect(where.current?.href).toBe('/getting-started/');
    expect(where.previous?.href).toBe('/');
    expect(where.next?.href).toBe('/tutorial/');
  });

  it('puts a child page right after its parent', () => {
    const order = flattenNav(NAV).map((page) => page.href);
    expect(order.slice(order.indexOf('/theming/'), order.indexOf('/theming/') + 5)).toEqual([
      '/theming/',
      '/brand-to-app/',
      '/brand-theme/',
      '/tokens/',
      '/token-swatches/',
    ]);
  });

  it('marks API Reference as the current section, not the current page, for a generated api page', () => {
    const where = locate(NAV, SECTIONS, '/api/view/forms/');
    expect(where.current).toBeNull();
    expect(where.section?.href).toBe('/api-reference/');
    expect(where.next).toBeNull();
  });

  it('marks the conformance index as the current page, and as the section of a component\'s page', () => {
    expect(locate(NAV, SECTIONS, '/conformance/').current?.href).toBe('/conformance/');
    const where = locate(NAV, SECTIONS, '/conformance/menu/');
    expect(where.current).toBeNull();
    expect(where.section?.href).toBe('/conformance/');
  });

  it('has no previous page for the first entry and no next for the last', () => {
    expect(locate(NAV, SECTIONS, '/').previous).toBeNull();
    expect(locate(NAV, SECTIONS, '/editor-support/').next).toBeNull();
  });
});
