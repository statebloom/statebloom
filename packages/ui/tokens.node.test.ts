import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import {
  contrastRatio,
  flattenTokens,
  FOCUS_RING_SURFACES,
  renderTokensCss,
  THEME_NAMES,
  THEMES,
  themeColours,
} from '../../scripts/gen-ui-tokens.mjs';
import { tailwindTheme } from '../../scripts/statebloom-guards/design-tokens.mjs';
import {
  MOTION_DURATION_BASE,
  MOTION_DURATION_FAST,
  MOTION_DURATION_SLOW,
  MOTION_EASE_STANDARD,
} from '../view/src/motion-tokens.js';

// tokens.json is the source of the package's design tokens and scripts/gen-ui-tokens.mjs writes
// tokens.css from it.

const tokensJson = readFileSync(new URL('./tokens.json', import.meta.url), 'utf8');
const tokensCss = readFileSync(new URL('./tokens.css', import.meta.url), 'utf8');

describe('tokens.css generation', () => {
  it('names a group root from DTCG $root, so tools and tokens.css agree on `destructive`', () => {
    const tokens = JSON.parse(tokensJson);
    expect(Object.keys(tokens.destructive)).not.toContain('DEFAULT');
    expect(flattenTokens(tokens)).toContainEqual(
      expect.objectContaining({ path: 'destructive.$root', name: 'destructive' })
    );
  });

  it('the committed tokens.css is what tokens.json generates', () => {
    // A hand edit to tokens.css, or a tokens.json change without regenerating, fails here.
    // Remedy: node scripts/gen-ui-tokens.mjs
    expect(tokensCss).toBe(renderTokensCss(JSON.parse(tokensJson)));
  });

  it('every token is in the tables of the Tokens page, with its default', () => {
    // guides/design_system_tokens.md is the source of the page.
    const guide = readFileSync(
      new URL('../../guides/design_system_tokens.md', import.meta.url),
      'utf8'
    );
    const section = guide.slice(guide.indexOf('## Every token, by group'));
    const tables = section.slice(0, section.indexOf('\n## ', 1));
    const rows = new Map(
      [...tables.matchAll(/^\| `(--[\w-]+)` +\| `([^`]+)` +\|/gm)].map(([, name, value]) => [
        name!,
        value!,
      ])
    );
    const defaults = (css: string) => {
      const found = new Map<string, string>();
      for (const [, name, value] of css.matchAll(/^\s*(--[\w-]+):\s*([^;]+);/gm)) {
        if (!found.has(name!)) found.set(name!, value!.replaceAll(/\s+/g, ' '));
      }
      return found;
    };
    const own = defaults(tokensCss);
    const tailwind = defaults(tailwindTheme());
    for (const [name, value] of own) {
      if (name === '--spacing' || name.startsWith('--color-')) continue;
      expect(rows.get(name), name).toBe(value);
    }
    for (const [name, value] of rows) {
      if (!own.has(name) || name === '--spacing') expect(tailwind.get(name), name).toBe(value);
    }
  });

  it('writes a font list, a value per media condition and a height in steps of --spacing', () => {
    const tokens = JSON.parse(tokensJson);
    tokens['sb-font'].body.$value = ['Source Sans 3', 'sans-serif'];
    tokens['sb-target'].min.$extensions['app.statebloom.media'] = {
      '(hover: none)': { value: 30, unit: 'px' },
    };
    const css = renderTokensCss(tokens);
    expect(css).toContain("--sb-font-body: 'Source Sans 3', sans-serif;");
    expect(css).toMatch(/@media \(hover: none\) \{\s*:where\(:root\) \{\s*--sb-target-min: 30px;/);
    tokens['sb-control'].md.$value.value = 3;
    expect(() => renderTokensCss(tokens)).toThrow(/sb-control\.md: spacing: 10 is not its \$value/);
  });

  it('refuses a colour with a value per media condition: a theme is one already', () => {
    const tokens = JSON.parse(tokensJson);
    const colour = tokens.structural['sb-surface'];
    colour.$extensions['app.statebloom.media'] = { print: colour.$value };
    expect(() => renderTokensCss(tokens)).toThrow(/structural\.sb-surface: only a :root token/);
  });

  it('refuses a :root token without the sb- prefix', () => {
    // A page's own property of that name must not be able to restyle the components.
    const tokens = JSON.parse(tokensJson);
    const name = 'surface';
    tokens.structural[name] = tokens.structural[`sb-${name}`];
    delete tokens.structural[`sb-${name}`];
    expect(() => renderTokensCss(tokens)).toThrow(
      `structural.${name}: --${name} goes on :root, so its name must start with "sb-"`
    );
  });

  it('refuses a colour token with no dark value, so dark cannot show a light colour', () => {
    const tokens = JSON.parse(tokensJson);
    delete tokens['sb-success'].soft.$extensions['app.statebloom.themes'].dark;
    expect(() => renderTokensCss(tokens)).toThrow(/sb-success\.soft: no "dark" value/);
  });

  it('points --sb-focus-ring at --sb-accent-strong in every block that sets the accent', () => {
    // A brand override of --sb-accent-strong, in any theme, moves the focus ring with it. A literal
    // here would leave the ring at the shipped accent while buttons and checkboxes take the brand.
    const blocks = [...tokensCss.matchAll(/\{([^{}]*)\}/g)].map(([, body = '']) => body);
    const accentBlocks = blocks.filter((body) => body.includes('--sb-accent-strong:'));
    expect(accentBlocks).toHaveLength(2 + 2 * THEMES.length); // light, print, each theme twice
    for (const body of accentBlocks) {
      expect(body).toContain('--sb-focus-ring: var(--sb-accent-strong);');
    }
  });

  it("the view package's motion constants equal the motion tokens they cite", () => {
    // `@statebloom/view` cannot read CSS at runtime, so it keeps the timing as numbers.
    const { motion } = JSON.parse(tokensJson);
    const ms = (key: string): number => motion[key].$value.value / 1000;
    expect(MOTION_DURATION_FAST).toBe(ms('transition-duration-fast'));
    expect(MOTION_DURATION_BASE).toBe(ms('transition-duration-base'));
    expect(MOTION_DURATION_SLOW).toBe(ms('transition-duration-slow'));
    expect(MOTION_EASE_STANDARD).toEqual(motion['ease-standard'].$value);
  });

  it('refuses follow: true on a token that is not an alias', () => {
    const tokens = JSON.parse(tokensJson);
    tokens.structural['sb-text-soft'].$extensions['app.statebloom.tailwind'] = { follow: true };
    expect(() => renderTokensCss(tokens)).toThrow(
      /structural\.sb-text-soft: follow: true needs an alias/
    );
  });
});

describe.each(['light', ...THEMES.map(({ name }) => name)])('%s theme: tone ladder', (theme) => {
  const colours = themeColours(JSON.parse(tokensJson), theme);
  const colour = (name: string): [number, number, number] => {
    const found = colours.get(`sb-${name}`);
    if (found === undefined) throw new Error(`no --sb-${name} in ${theme}`);
    return found;
  };
  const surface = colour('surface');

  // Every tone family sits on the same ladder: a `-soft` chip is a tint of the surface it sits on,
  // and a `-strong` fill (the default primary button) stands apart from it. A family that reuses
  // the other appearance's values (a near-white `-soft` and a mid-gray `-strong` in dark) fails both.
  it.each(['accent', 'neutral', 'info', 'success', 'warning', 'danger'])('%s', (tone) => {
    expect(contrastRatio(colour(`${tone}-soft`), surface)).toBeLessThan(1.5);
    expect(contrastRatio(colour(`${tone}-strong`), surface)).toBeGreaterThanOrEqual(3);
  });

  // SC 1.4.11: `border-control` is the boundary of an input, a slider thumb and the OFF switch track
  // (which is filled with it), so it must reach 3:1 on the page and on a surface in every theme.
  it.each(['app-bg', 'surface'])('the control border reaches 3:1 on %s', (name) => {
    expect(contrastRatio(colour('border-control'), colour(name))).toBeGreaterThanOrEqual(3);
  });

  // SC 1.4.11: the ring is var(--sb-accent-strong), so this is the shipped accent against each surface.
  it.each(FOCUS_RING_SURFACES)('the focus ring reaches 3:1 on %s', (name) => {
    expect(contrastRatio(colour('focus-ring'), colour(name))).toBeGreaterThanOrEqual(3);
  });
});

// SC 1.4.3: body text (`app-fg`) and the secondary text of hints, labels, placeholders and
// outside-month days (`text-muted`, `text-soft`) sit on the page and on both surfaces in every
// screen. The Catppuccin flavors are not in tokens.json; src/catppuccin-contrast.node.test.ts checks
// these pairs for them, read from themes/catppuccin.css.
const STRUCTURAL_TEXT = ['app-fg', 'text-muted', 'text-soft'];
const TEXT_SURFACES = ['app-bg', 'surface', 'surface-muted'];

/** The structural text pairs of `theme` below 4.5:1, as `<fg> on <bg>`. */
function structuralTextShortfalls(tokens: unknown, theme: string): string[] {
  const colours = themeColours(tokens, theme);
  const colour = (name: string): [number, number, number] => {
    const found = colours.get(`sb-${name}`);
    if (found === undefined) throw new Error(`no opaque --sb-${name} in ${theme}`);
    return found;
  };
  return STRUCTURAL_TEXT.flatMap((fg) =>
    TEXT_SURFACES.filter((bg) => contrastRatio(colour(fg), colour(bg)) < 4.5).map(
      (bg) => `${fg} on ${bg}`
    )
  );
}

/** A copy of tokens.json with `structural.sb-<name>` set to `components` in `theme`. */
function plantStructural(name: string, theme: string, components: number[]): unknown {
  const tokens = JSON.parse(tokensJson);
  const token = tokens.structural[`sb-${name}`];
  const value = { colorSpace: 'oklch', components };
  if (theme === 'light') token.$value = value;
  else token.$extensions['app.statebloom.themes'][theme] = value;
  return tokens;
}

describe('structural text contrast', () => {
  it.each(THEME_NAMES)(
    '%s: app-fg, text-muted and text-soft reach 4.5:1 on each surface',
    (theme) => {
      expect(structuralTextShortfalls(JSON.parse(tokensJson), theme)).toEqual([]);
    }
  );

  it.each(THEME_NAMES.flatMap((theme) => ['text-muted', 'text-soft'].map((name) => [theme, name])))(
    '%s: reports %s planted at the surface colour, on every surface',
    (theme, name) => {
      const surface = themeColours(JSON.parse(tokensJson), theme).get('sb-surface');
      if (surface === undefined) throw new Error(`no opaque --sb-surface in ${theme}`);
      const tokens = plantStructural(name, theme, surface);
      expect(structuralTextShortfalls(tokens, theme)).toEqual(
        TEXT_SURFACES.map((bg) => `${name} on ${bg}`)
      );
    }
  );

  it('reports light text-soft at 4.35:1 on surface-muted, though it passes on app-bg and surface', () => {
    // oklch(0.54 0.014 169.73) is 4.64:1 on app-bg, 5.02:1 on surface and 4.35:1 on surface-muted:
    // above the 3:1 non-text minimum and below the 4.5:1 text minimum.
    const tokens = plantStructural('text-soft', 'light', [0.54, 0.014, 169.73]);
    expect(structuralTextShortfalls(tokens, 'light')).toEqual(['text-soft on surface-muted']);
  });
});
