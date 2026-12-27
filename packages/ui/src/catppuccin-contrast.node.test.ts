import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

// WCAG 2 contrast of the token pairs the factories put together, for the themes in tokens.css and
// the Catppuccin flavors in themes/catppuccin.css. Both files are parsed as they ship; `oklch()` is
// converted to linear sRGB here, so the test needs no browser.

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

type Oklch = readonly [l: number, c: number, h: number];

function oklch(tokens: Declarations, token: string): Oklch {
  const value = tokens.get(`--sb-${token}`);
  // `--sb-focus-ring: var(--sb-accent-strong)` in tokens.css: the colour of the property it points at.
  const alias = value === undefined ? null : /^var\(--sb-([\w-]+)\)$/.exec(value);
  if (alias?.[1] !== undefined) return oklch(tokens, alias[1]);
  const match = value === undefined ? null : /^oklch\(([\d.]+) ([\d.]+) ([\d.]+)\)$/.exec(value);
  if (match === null) throw new Error(`--sb-${token} is not an opaque oklch() colour: ${value}`);
  return [Number(match[1]), Number(match[2]), Number(match[3])];
}

/** OKLCH to linear sRGB, through OKLab with Björn Ottosson's published matrices. */
function linearSrgb([l, c, h]: Oklch): readonly [number, number, number] {
  const a = c * Math.cos((h * Math.PI) / 180);
  const b = c * Math.sin((h * Math.PI) / 180);
  const long = (l + 0.3963377774 * a + 0.2158037573 * b) ** 3;
  const medium = (l - 0.1055613458 * a - 0.0638541728 * b) ** 3;
  const short = (l - 0.0894841775 * a - 1.291485548 * b) ** 3;
  return [
    4.0767416621 * long - 3.3077115913 * medium + 0.2309699292 * short,
    -1.2684380046 * long + 2.6097574011 * medium - 0.3413193965 * short,
    -0.0041960863 * long - 0.7034186147 * medium + 1.707614701 * short,
  ];
}

/** WCAG 2 relative luminance; a channel outside sRGB is clipped, as it is drawn. */
function luminance(colour: Oklch): number {
  const [r, g, b] = linearSrgb(colour).map((channel) => Math.min(1, Math.max(0, channel)));
  return 0.2126 * (r ?? 0) + 0.7152 * (g ?? 0) + 0.0722 * (b ?? 0);
}

function contrast(x: Oklch, y: Oklch): number {
  const [lighter, darker] = [luminance(x), luminance(y)].sort((p, q) => q - p);
  return ((lighter ?? 0) + 0.05) / ((darker ?? 0) + 0.05);
}

interface Pair {
  readonly bg: string;
  readonly fg: string;
  readonly min: number;
}

const TEXT = 4.5;
const NON_TEXT = 3;
const SURFACES = ['app-bg', 'surface', 'surface-muted'];
const TONES = ['accent', 'success', 'warning', 'danger', 'info', 'neutral'];

const PAIRS: ReadonlyArray<Pair> = [
  // Body text, hints and labels, placeholders and outside-month days.
  ...['app-fg', 'text-muted', 'text-soft'].flatMap((fg) =>
    SURFACES.map((bg) => ({ fg, bg, min: TEXT }))
  ),
  // A checked radio card or checkbox card keeps its app-fg label on accent-soft.
  { fg: 'app-fg', bg: 'accent-soft', min: TEXT },
  // Badges, tinted cards, toasts, error panels, highlighted options and in-range days.
  ...TONES.map((tone) => ({ fg: `${tone}-soft-text`, bg: `${tone}-soft`, min: TEXT })),
  // Primary buttons, the checkbox mark and the selected day on a strong fill, at rest and hovered.
  ...TONES.flatMap((tone) =>
    [`${tone}-strong`, `${tone}-strong-hover`].map((bg) => ({
      fg: `${tone}-contrast`,
      bg,
      min: TEXT,
    }))
  ),
  // Ghost and outline buttons and field error messages put tone text straight on a surface.
  ...['accent', 'success', 'warning', 'danger', 'info'].flatMap((tone) =>
    SURFACES.map((bg) => ({ fg: `${tone}-soft-text`, bg, min: TEXT }))
  ),
  // Control boundaries, the focus indicator, checked and on fills, and the invalid border.
  ...['border-control', 'focus-ring', 'accent-strong', 'danger-strong'].flatMap((fg) =>
    SURFACES.map((bg) => ({ fg, bg, min: NON_TEXT }))
  ),
  // Every strong fill against surface-muted, the progress() track (SC 1.4.11). accent-strong and
  // danger-strong are covered above.
  ...['neutral', 'info', 'success', 'warning'].map((tone) => ({
    fg: `${tone}-strong`,
    bg: 'surface-muted',
    min: NON_TEXT,
  })),
];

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
    expect(contrast(oklch(tokens, fg), oklch(tokens, bg))).toBeGreaterThanOrEqual(min);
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
      const failing = PAIRS.filter(
        ({ bg, fg, min }) => contrast(oklch(tokens, fg), oklch(tokens, bg)) < min
      ).map(({ bg, fg }) => `${fg} on ${bg}`);
      expect(failing).toEqual(SURFACES.map((bg) => `${name} on ${bg}`));
    }
  );
});
