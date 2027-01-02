// The popup markup the component pages show: the copy that the browser tests of `@statebloom/view` run
// is the one on the page, and no documented trigger submits a form around it.
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { DOCUMENTED } from '../../packages/view/src/overlays/native-popups.test.support.ts';

const PAGES = Object.keys(DOCUMENTED) as (keyof typeof DOCUMENTED)[];

const read = (path: string): string =>
  readFileSync(new URL(`../../${path}`, import.meta.url), 'utf8');

describe('popup markup the tests run', () => {
  it.each(PAGES)('is the first `html` block of the %s page', (name) => {
    expect(/^```html\n(.*?)^```/ms.exec(read(`site/usage/${name}.md`))![1]).toBe(DOCUMENTED[name]);
  });
});

describe('triggers in the documentation', () => {
  it.each([
    ...[...PAGES, 'tooltip', 'resizable'].map((name) => `site/usage/${name}.md`),
    'packages/view/README.md',
    'packages/ui/README.md',
    ...[...PAGES, 'tooltip'].map((name) => `packages/view/src/overlays/${name}.ts`),
    'packages/view/src/resizable.ts',
    'packages/ui/src/menu.ts',
    'packages/ui/src/popover.ts',
    'packages/ui/src/tooltip.ts',
    'packages/ui/src/resizable.ts',
  ])('no button of %s submits a form', (path) => {
    const text = read(path);
    const buttons = text.match(
      /<button\b[^>]*\sdata-(?:menu|popover|context|tooltip|resizable)[^>]*>/g
    );
    expect((buttons ?? []).filter((tag) => !tag.includes('type="button"'))).toEqual([]);
  });
});
