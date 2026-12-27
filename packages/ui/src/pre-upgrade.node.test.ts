// `pre-upgrade.css` of both packages is written by their `preUpgradeCss()`, and every element of the
// element manifests has rules there or a reason for none, so a new element cannot be forgotten.
// After a change of a table, `vitest run -u src/pre-upgrade.node.test.ts` rewrites the two files.
import { readFileSync } from 'node:fs';
import { VIEW_PRE_UPGRADE, preUpgradeCss as viewCss } from '@statebloom/view/pre-upgrade';
import { describe, expect, it } from 'vitest';
import { preUpgradeCss, UI_PRE_UPGRADE } from './pre-upgrade.js';

function manifestTags(pkg: string): string[] {
  const manifest = JSON.parse(
    readFileSync(new URL(`../../${pkg}/custom-elements.json`, import.meta.url), 'utf8')
  ) as { modules: { declarations?: { tagName?: string }[] }[] };
  return manifest.modules.flatMap((module) =>
    (module.declarations ?? []).flatMap(({ tagName }) => (tagName ? [tagName] : []))
  );
}

describe('pre-upgrade stylesheet', () => {
  it.each([
    ['view', VIEW_PRE_UPGRADE],
    ['ui', UI_PRE_UPGRADE],
  ])('decides about every element of @statebloom/%s', (pkg, table) => {
    expect(Object.keys(table).sort()).toEqual(
      manifestTags(pkg)
        .map((tag) => tag.replace(/^sb-/, ''))
        .sort()
    );
  });

  it('is the checked-in stylesheet of both packages', async () => {
    await expect(viewCss()).toMatchFileSnapshot('../../view/pre-upgrade.css');
    await expect(preUpgradeCss()).toMatchFileSnapshot('../pre-upgrade.css');
  });

  it('names every tag with the prefix it is given', () => {
    expect(
      preUpgradeCss('acme').match(/(?<![\w-])sb-(?!unit|label|gap|control|hint|error|pre-)/g)
    ).toBe(null);
  });
});
