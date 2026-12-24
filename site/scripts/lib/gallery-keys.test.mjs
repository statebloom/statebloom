import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { loadGallerySections, parseGroupOrder, parseSection } from './gallery-keys.mjs';

const GALLERY = join(dirname(fileURLToPath(import.meta.url)), '..', '..', '..', 'examples', 'gallery');

describe('parseSection', () => {
  const source = `
    import type { GallerySection } from '../section.js';
    export const section: GallerySection = {
      id: 'tabs',
      title: 'Tabs',
      group: 'Navigation',
      module: '@statebloom/ui/tabs',
      summary: 'A tab strip.',
      keys: [
        { keys: 'Arrow Right', action: 'Next tab.' },
        { keys: 'Home', action: 'First tab.' },
      ],
      render: () => html\`\${1}\`,
    };`;

  it('reads the identity fields and the key rows', () => {
    expect(parseSection(source, 'tabs.ts')).toEqual({
      group: 'Navigation',
      id: 'tabs',
      keys: [
        { action: 'Next tab.', keys: 'Arrow Right' },
        { action: 'First tab.', keys: 'Home' },
      ],
      module: '@statebloom/ui/tabs',
      summary: 'A tab strip.',
      title: 'Tabs',
    });
  });

  it('returns no rows for a section without keys', () => {
    const bare = source.replace(/keys: \[[\s\S]*?\],\n/, '');
    expect(parseSection(bare, 'tabs.ts').keys).toEqual([]);
  });

  it('skips a render function with nested templates, braces and quotes in strings', () => {
    const tricky = `export const section = {
      id: "x", title: 'It\\'s', group: 'Forms', module: '@statebloom/ui/x', summary: 'S.',
      render: () => html\`<p>\${items.map((i) => html\`<b>\${'}'}</b>\`)} }</p>\`,
      keys: [{ keys: 'A', action: 'B.' }],
    };`;
    const parsed = parseSection(tricky, 'x.ts');
    expect(parsed.title).toBe("It's");
    expect(parsed.keys).toEqual([{ action: 'B.', keys: 'A' }]);
  });

  it('rejects a key row that is not a string literal, naming the file', () => {
    const computed = source.replace("action: 'Next tab.'", 'action: NEXT');
    expect(() => parseSection(computed, 'tabs.ts')).toThrow(/tabs\.ts.*action/);
  });
});

describe('loadGallerySections', () => {
  it.skipIf(!existsSync(join(GALLERY, 'src', 'sections')))(
    'finds the keys of every gallery section that declares them, in page order',
    () => {
      const sections = loadGallerySections(GALLERY).sections.filter((section) => section.keys.length > 0);
      const declaring = readdirSync(join(GALLERY, 'src', 'sections')).filter((name) =>
        /^ {2}keys: \[/m.test(readFileSync(join(GALLERY, 'src', 'sections', name), 'utf8'))
      );
      expect(sections.map((section) => section.id).toSorted()).toEqual(
        declaring.map((name) => name.replace(/\.ts$/, '')).toSorted()
      );
      const groups = parseGroupOrder(readFileSync(join(GALLERY, 'src', 'section.ts'), 'utf8'));
      const order = sections.map((section) => groups.indexOf(section.group));
      expect(order).toEqual(order.toSorted((a, b) => a - b));
      expect(sections.find((section) => section.id === 'tabs')?.keys.length).toBeGreaterThan(0);
    }
  );
});
