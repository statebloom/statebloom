// The data behind the docs site's Token swatches page (`colourMatrix`, `toneMatrix` in
// scripts/gen-ui-tokens.mjs): every colour token in every theme tokens.css has, with the value
// tokens.css carries, so a swatch is never a colour the stylesheet does not paint.

import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { THEME_NAMES, THEMES } from '../../packages/ui/theme/tokens.mjs';
import { colourMatrix, TONE_FAMILIES, TONE_SLOTS, toneMatrix } from '../gen-ui-tokens.mjs';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '../..');
const tokens = JSON.parse(readFileSync(resolve(ROOT, 'packages/ui/tokens.json'), 'utf8'));
const css = readFileSync(resolve(ROOT, 'packages/ui/tokens.css'), 'utf8');

/** The `--name: value` declarations of the block whose selector starts with `selector`. */
function declarations(selector: string): Map<string, string> {
  const start = css.indexOf(`${selector} {`);
  expect(start, `no ${selector} block in tokens.css`).toBeGreaterThanOrEqual(0);
  const body = css.slice(css.indexOf('{', start) + 1, css.indexOf('\n}', start));
  return new Map([...body.matchAll(/--([a-z0-9-]+):\s*([^;]+);/g)].map((m) => [m[1], m[2]]));
}

const BLOCKS: Record<string, string> = {
  light: ":where(:root, [data-theme='light'], [data-theme='system'])",
  ...Object.fromEntries(
    THEMES.map(({ name }: { name: string }) => [name, `:where([data-theme='${name}'])`])
  ),
};

describe('colourMatrix', () => {
  const matrix = colourMatrix(tokens);

  it('covers all four themes', () => {
    expect(THEME_NAMES).toEqual(['light', 'dark', 'high-contrast', 'dark-high-contrast']);
    for (const colour of matrix) expect(Object.keys(colour.values)).toEqual(THEME_NAMES);
  });

  it.each(THEME_NAMES)('gives each colour the value tokens.css carries in %s', (theme) => {
    const written = declarations(BLOCKS[theme]);
    const compared = matrix.filter(
      (colour: { name: string }) => written.get(colour.name)?.startsWith('oklch(') === true
    );
    // Most tokens are literals in the block; a few are aliases (var(--…)) and `destructive-*` has no
    // custom property of its own.
    expect(compared.length).toBeGreaterThan(40);
    for (const colour of compared) {
      expect(colour.values[theme], `--${colour.name} in ${theme}`).toBe(written.get(colour.name));
    }
  });

  it('lists the tone slots of every tone family', () => {
    const names = new Set(matrix.map((colour: { name: string }) => colour.name));
    for (const [, family] of TONE_FAMILIES) {
      for (const slot of TONE_SLOTS) expect(names.has(`sb-${family}-${slot}`)).toBe(true);
    }
  });
});

describe('toneMatrix', () => {
  const rows = toneMatrix(tokens);

  it('has a row per theme and tone, with the contrast of the pairs the primitives paint', () => {
    expect(rows).toHaveLength(THEME_NAMES.length * TONE_FAMILIES.length);
    for (const row of rows) {
      expect(row.primary).toBeGreaterThanOrEqual(4.5);
      expect(row.badge).toBeGreaterThanOrEqual(4.5);
    }
  });

  it('matches the contrast table in the tokens guide', () => {
    const guide = readFileSync(resolve(ROOT, 'guides/design_system_tokens.md'), 'utf8');
    const row = rows.find(
      (r: { theme: string; tone: string }) =>
        r.theme === 'dark-high-contrast' && r.tone === 'warning'
    );
    expect(guide).toContain(
      `| \`dark-high-contrast\` | \`warning\`     | ${row.primary.toFixed(2)}:1`
    );
  });
});
