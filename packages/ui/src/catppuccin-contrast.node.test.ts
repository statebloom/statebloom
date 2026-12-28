import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

// WCAG 2 contrast of the token pairs the factories put together, for the themes in tokens.css and
// the Catppuccin flavors in themes/catppuccin.css. Both files are parsed as they ship, and the pairs and
// the arithmetic are those of `statebloom-theme`, so the test needs no browser.

type Oklch = readonly [l: number, c: number, h: number];

interface Pair {
  readonly bg: string;
  readonly fg: string;
  readonly min: number;
}

/** A module of ../theme, which is plain JavaScript outside this TypeScript project's `rootDir`. */
const themeModule = (name: string): Promise<unknown> =>
  import(new URL(`../theme/${name}.mjs`, import.meta.url).href);

const { contrastRatio, linearSrgb } = (await themeModule('colour')) as {
  contrastRatio(x: Oklch, y: Oklch): number;
  linearSrgb(colour: Oklch): readonly number[];
};
const { PAIRS, shortfalls, SURFACES } = (await themeModule('pairs')) as {
  readonly PAIRS: readonly Pair[];
  shortfalls(colour: (name: string) => Oklch): readonly Pair[];
  readonly SURFACES: readonly string[];
};

type Declarations = ReadonlyMap<string, string>;

/**
 * The declarations of every innermost rule (`selector { … }` with no nested block), keyed by
 * selector. A selector that appears again keeps its first block, which in tokens.css is the one
 * outside `@media`. At-rule blocks such as `@theme` are skipped.
 */
function ruleBlocks(css: string): ReadonlyMap<string, Declarations> {
  const blocks = new Map<string, Declarations>();
  const source = css.replaceAll(/\/\*[\s\S]*?\*\//g, '');
  for (const [, prelude = '', body = ''] of source.matchAll(/([^{}]+)\{([^{}]*)\}/g)) {
    const selector = prelude.trim().replaceAll(/\s+/g, ' ');
    if (selector.startsWith('@') || blocks.has(selector)) continue;
    const declarations = new Map<string, string>();
    for (const declaration of body.split(';')) {
      const colon = declaration.indexOf(':');
      if (colon > 0) {
        declarations.set(declaration.slice(0, colon).trim(), declaration.slice(colon + 1).trim());
      }
    }
    blocks.set(selector, declarations);
  }
  return blocks;
}

function block(blocks: ReadonlyMap<string, Declarations>, selector: string): Declarations {
  const found = blocks.get(selector);
  if (found === undefined) throw new Error(`no rule for ${selector}`);
  return found;
}

const tokensCss = ruleBlocks(readFileSync(new URL('../tokens.css', import.meta.url), 'utf8'));
const catppuccinCss = ruleBlocks(
  readFileSync(new URL('../themes/catppuccin.css', import.meta.url), 'utf8')
);

const FLAVORS = ['latte', 'frappe', 'macchiato', 'mocha'] as const;
const flavorBlock = (flavor: string) => block(catppuccinCss, `:where([data-theme='${flavor}'])`);

const THEMES: ReadonlyArray<{ readonly name: string; readonly tokens: Declarations }> = [
  {
    name: 'light',
    tokens: block(tokensCss, ":where(:root, [data-theme='light'], [data-theme='system'])"),
  },
  { name: 'dark', tokens: block(tokensCss, ":where([data-theme='dark'])") },
  { name: 'high-contrast', tokens: block(tokensCss, ":where([data-theme='high-contrast'])") },
  {
    name: 'dark-high-contrast',
    tokens: block(tokensCss, ":where([data-theme='dark-high-contrast'])"),
  },
  ...FLAVORS.map((flavor) => ({ name: flavor, tokens: flavorBlock(flavor) })),
];

/** Every custom property a theme block in tokens.css sets to a colour. */
const COLOUR_TOKENS = [
  ...new Set(
    [...tokensCss]
      .filter(([selector]) => selector.includes('data-theme'))
      .flatMap(([, declarations]) =>
        [...declarations]
          .filter(([name, value]) => name.startsWith('--') && /^(?:oklch|rgb|var)\(/.test(value))
          .map(([name]) => name)
      )
  ),
].sort();

function oklch(tokens: Declarations, token: string): Oklch {
  const value = tokens.get(`--sb-${token}`);
  // `--sb-focus-ring: var(--sb-accent-strong)` in tokens.css: the colour of the property it points at.
  const alias = value === undefined ? null : /^var\(--sb-([\w-]+)\)$/.exec(value);
  if (alias?.[1] !== undefined) return oklch(tokens, alias[1]);
  const match = value === undefined ? null : /^oklch\(([\d.]+) ([\d.]+) ([\d.]+)\)$/.exec(value);
  if (match === null) throw new Error(`--sb-${token} is not an opaque oklch() colour: ${value}`);
  return [Number(match[1]), Number(match[2]), Number(match[3])];
}

describe('themes/catppuccin.css', () => {
  it.each(FLAVORS)('%s sets color-scheme and every colour token, and nothing else', (flavor) => {
    const tokens = flavorBlock(flavor);
    expect(tokens.get('color-scheme')).toBe(flavor === 'latte' ? 'light' : 'dark');
    expect([...tokens.keys()].filter((name) => name !== 'color-scheme').sort()).toEqual(
      COLOUR_TOKENS
    );
  });

  it.each(FLAVORS)('%s keeps every opaque colour inside sRGB', (flavor) => {
    const tokens = flavorBlock(flavor);
    for (const name of COLOUR_TOKENS.filter((token) => token !== '--sb-overlay')) {
      for (const channel of linearSrgb(oklch(tokens, name.slice('--sb-'.length)))) {
        expect(channel, name).toBeGreaterThanOrEqual(-1e-4);
        expect(channel, name).toBeLessThanOrEqual(1 + 1e-4);
      }
    }
  });
});

describe.each(THEMES)('$name theme: WCAG 2 contrast', ({ tokens }) => {
  it.each(PAIRS)('$fg on $bg reaches $min:1', ({ bg, fg, min }) => {
    expect(contrastRatio(oklch(tokens, fg), oklch(tokens, bg))).toBeGreaterThanOrEqual(min);
  });
});

// The pairs above fail a flavor whose text-muted or text-soft drops below 4.5:1 on a surface:
// planted at the flavor's own surface colour, each misses on all three surfaces and nothing else
// moves.
describe.each(FLAVORS)('%s: planted structural text', (flavor) => {
  it.each(['text-muted', 'text-soft'])(
    '%s at the surface colour fails on every surface',
    (name) => {
      const tokens = new Map(flavorBlock(flavor));
      tokens.set(`--sb-${name}`, tokens.get('--sb-surface') ?? '');
      const failing = shortfalls((token) => oklch(tokens, token));
      expect(failing.map(({ bg, fg }) => `${fg} on ${bg}`)).toEqual(
        SURFACES.map((bg) => `${name} on ${bg}`)
      );
    }
  );
});
