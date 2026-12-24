import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import {
  COMPONENT_MAP,
  componentNavGroups,
  componentPageFiles,
  componentProblems,
  loadComponentSections,
  loadManifestElements,
  parseStylingHooks,
} from './lib/component-pages.mjs';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
const { groups, sections } = loadComponentSections(ROOT);
const elements = loadManifestElements(ROOT);

describe('the section-to-element map (COMPONENT_MAP)', () => {
  it('covers every gallery section and every manifest element of the repository', () => {
    expect(componentProblems(sections, elements)).toEqual([]);
  });

  it('names a gallery section that has no entry', () => {
    // A section that shows no element of its own, so only the section is missing.
    const without = { ...COMPONENT_MAP };
    delete without['nested-layers'];
    expect(componentProblems(sections, elements, without)).toEqual([
      expect.stringContaining('The gallery section "nested-layers" (examples/gallery/src/sections/nested-layers.ts) has no entry'),
    ]);
  });

  it('names a manifest element no entry lists', () => {
    const withoutCombobox = { ...COMPONENT_MAP, combobox: { ...COMPONENT_MAP.combobox, elements: [] } };
    expect(componentProblems(sections, elements, withoutCombobox)).toEqual([
      expect.stringContaining('The element <sb-combobox> (packages/view/custom-elements.json) is in no COMPONENT_MAP entry'),
    ]);
  });

  it('accepts an element listed by two sections, and rejects an unknown element, section or related id', () => {
    const tampered = {
      ...COMPONENT_MAP,
      accordion: { ...COMPONENT_MAP.accordion, elements: [...COMPONENT_MAP.accordion.elements, 'sb-overlay', 'sb-nope'] },
      ghost: {},
      badge: { ...COMPONENT_MAP.badge, related: ['missing'] },
    };
    const problems = componentProblems(sections, elements, tampered);
    expect(problems).toHaveLength(3);
    expect(problems).toEqual(
      expect.arrayContaining([
        expect.stringContaining('"ghost" but there is no gallery section'),
        expect.stringContaining('lists <sb-nope>'),
        expect.stringContaining('lists "missing" as related'),
      ])
    );
  });

  it('works on sections and elements it is given, not only on the repository', () => {
    const fixtureSections = [{ id: 'one' }, { id: 'two' }];
    const fixtureElements = [{ pkg: 'ui', tag: 'sb-one' }, { pkg: 'view', tag: 'sb-two' }];
    expect(componentProblems(fixtureSections, fixtureElements, { one: { elements: ['sb-one'] }, two: {} })).toEqual([
      expect.stringContaining('<sb-two> (packages/view/custom-elements.json)'),
    ]);
  });
});

describe('the component sidebar groups', () => {
  it('has the index, then one group per gallery group in gallery order, one page per section', () => {
    const nav = componentNavGroups(sections, groups);
    expect(nav[0]).toEqual({ group: 'Components', pages: [{ href: '/components/', title: 'All components' }] });
    expect(nav.slice(1).map((entry) => entry.group)).toEqual(groups.map((group) => `Components: ${group}`));
    const hrefs = nav.slice(1).flatMap((entry) => entry.pages.map((page) => page.href));
    expect(hrefs.toSorted()).toEqual(sections.map((section) => `/components/${section.id}/`).toSorted());
    expect(componentPageFiles(sections)).toHaveLength(sections.length);
  });

  it('leaves out a group without sections and orders sections as given', () => {
    const nav = componentNavGroups(
      [{ id: 'b', title: 'B', group: 'Forms' }, { id: 'a', title: 'A', group: 'Forms' }],
      ['Actions', 'Forms']
    );
    expect(nav.map((entry) => entry.group)).toEqual(['Components', 'Components: Forms']);
    expect(nav[1].pages.map((page) => page.href)).toEqual(['/components/b/', '/components/a/']);
  });
});

describe('parseStylingHooks', () => {
  const readme = `
<!-- generated:ui-styling-hooks -->

| Tag | \`:state()\` | \`data-*\` | Custom properties read | \`size\` |
| --- | --- | --- | --- | --- |
| \`sb-a\` | none | \`data-x\` \`data-y\` | \`--accent\` | \`sm\` \`md\` |
| \`sb-b\` | \`on\` | none | none | none |

<!-- /generated:ui-styling-hooks -->`;

  it('reads each row, with none as an empty list', () => {
    const hooks = parseStylingHooks(readme);
    expect(hooks.get('sb-a')).toEqual({ states: [], data: ['data-x', 'data-y'], properties: ['--accent'], sizes: ['sm', 'md'] });
    expect(hooks.get('sb-b')).toEqual({ states: ['on'], data: [], properties: [], sizes: [] });
  });

  it('throws when the block or its rows are missing', () => {
    expect(() => parseStylingHooks('no block')).toThrow(/generated:ui-styling-hooks/);
    expect(() => parseStylingHooks('<!-- generated:ui-styling-hooks -->\n<!-- /generated:ui-styling-hooks -->')).toThrow(/no rows/);
  });

  it('covers the elements of the repository README', async () => {
    const { readFileSync } = await import('node:fs');
    const hooks = parseStylingHooks(readFileSync(join(ROOT, 'packages', 'ui', 'README.md'), 'utf8'));
    for (const { pkg, tag } of elements.filter((element) => element.pkg === 'ui')) {
      expect(hooks.has(tag), `${tag} is in the styling-hooks table`).toBe(true);
    }
  });
});
