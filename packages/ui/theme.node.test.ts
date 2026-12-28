// `statebloom-theme`: the theme it derives from a brand's colours, what it reads and refuses, and what it
// prints. fixtures/brand/ has the files. figma.light.json and figma.dark.json follow the format Figma's help
// shows for its variables; they were written by hand, because no real export was available.
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { runThemeCli } from './theme/cli.mjs';
import {
  contrastRatio,
  fitSrgb,
  fromHex,
  fromSrgb,
  inSrgb,
  roundColour,
  toHex,
} from './theme/colour.mjs';
import { deriveTheme, explainFailures } from './theme/derive.mjs';
import { PAIRS } from './theme/pairs.mjs';
import { THEME_NAMES, themeColours } from './theme/tokens.mjs';

type Oklch = [l: number, c: number, h: number];

const tokens = JSON.parse(readFileSync(new URL('./tokens.json', import.meta.url), 'utf8'));
const fixture = (name: string) =>
  fileURLToPath(new URL(`./fixtures/brand/${name}`, import.meta.url));

const shipped = (theme: string): Map<string, Oklch> => {
  const colours = [...themeColours(tokens, theme)] as [string, Oklch][];
  return new Map(
    colours
      .filter(([name]) => name !== 'sb-focus-ring')
      .map(([name, colour]) => [name.slice('sb-'.length), colour])
  );
};

/** Every combination of 9 values per channel: the corners, edges and inside of sRGB. */
const GRID = Array.from({ length: 9 ** 3 }, (_, i) =>
  roundColour(fromSrgb([i % 9, Math.floor(i / 9) % 9, Math.floor(i / 81)].map((n) => n / 8)))
) as Oklch[];

/** WCAG 2 contrast of two `#rrggbb`, as a checker computes it: written here apart from theme/colour.mjs. */
function wcagRatio(...hexes: [string, string]): number {
  const [x, y] = hexes.map((hex) => {
    const [r, g, b] = hex
      .match(/[\da-f]{2}/g)!
      .map((pair) => Number.parseInt(pair, 16) / 255)
      .map((channel) =>
        channel <= 0.04045 ? channel / 12.92 : ((channel + 0.055) / 1.055) ** 2.4
      );
    return 0.2126 * r! + 0.7152 * g! + 0.0722 * b! + 0.05;
  });
  return Math.max(x!, y!) / Math.min(x!, y!);
}

describe.each(THEME_NAMES)('a derived %s theme', (name) => {
  const highContrast = name.endsWith('high-contrast');
  const base = { hand: new Map<string, Oklch>(), highContrast, shipped: shipped(name) };
  const surfaceOrText = new Set([
    'app-bg',
    'surface',
    'surface-muted',
    'app-fg',
    'text-muted',
    'text-soft',
    'border-control',
  ]);

  it.each([
    ['an accent', (brand: Oklch) => ({ accent: brand })],
    ['a neutral', (brand: Oklch) => ({ neutral: brand })],
    ['both', (brand: Oklch) => ({ accent: brand, neutral: brand })],
  ])('passes every pair, with the aims in high contrast, with %s of any color', (_, brandOf) => {
    const problems: string[] = [];
    for (const brand of GRID) {
      const { changed, colours, pairs } = deriveTheme({ ...base, ...brandOf(brand) });
      for (const { aim, bg, fg, min, ratio } of pairs) {
        if (ratio < (highContrast ? aim : min))
          problems.push(`${toHex(brand)}: ${fg} on ${bg} is ${ratio}`);
      }
      for (const token of changed) {
        const colour = colours.get(token);
        // The brand itself is in sRGB; written with 4 places it can be a hair outside.
        if (!inSrgb(colour) && toHex(colour) !== toHex(brand)) {
          problems.push(`${toHex(brand)}: ${token} is not in sRGB`);
        }
      }
      const [rest, hovered] = ['accent-strong', 'accent-strong-hover'].map((token) =>
        toHex(colours.get(token))
      );
      if (rest === hovered) problems.push(`${toHex(brand)}: no change under the pointer`);
    }
    expect(problems).toEqual([]);
  });

  it('passes every pair with the 8-bit colors that are drawn', () => {
    const channels = [0, 64, 128, 191, 255];
    const problems: string[] = [];
    let judged = 0;
    for (let i = 0; i < 125; i += 1) {
      const rgb = [i % 5, Math.floor(i / 5) % 5, Math.floor(i / 25)];
      const brand = roundColour(fromSrgb(rgb.map((n) => channels[n]! / 255))) as Oklch;
      for (const brands of [
        { accent: brand },
        { neutral: brand },
        { accent: brand, neutral: brand },
      ]) {
        const { colours, pairs } = deriveTheme({ ...base, ...brands });
        for (const { aim, bg, fg, ratio } of pairs) {
          judged += 1;
          const real = wcagRatio(toHex(colours.get(fg)), toHex(colours.get(bg)));
          if (real < aim) problems.push(`${toHex(brand)}: ${fg} on ${bg} is ${real}`);
          // The report says what a checker finds.
          if (Math.abs(real - ratio) > 1e-6) problems.push(`${fg} on ${bg}: ${ratio}, not ${real}`);
        }
      }
    }
    expect(judged).toBeGreaterThan(10_000);
    expect(problems).toEqual([]);
  });

  it('sets six colors from an accent, and the surfaces, borders, text and neutral tone from a neutral', () => {
    const brand = GRID[100]!;
    const accent = deriveTheme({ ...base, accent: brand }).changed;
    expect(accent.size).toBe(6);
    expect([...accent].every((token) => token.startsWith('accent-'))).toBe(true);
    const neutral = deriveTheme({ ...base, neutral: brand }).changed;
    for (const token of surfaceOrText) expect(neutral).toContain(token);
    expect([...neutral].some((token) => token.startsWith('accent-'))).toBe(false);
  });

  it('uses the accent itself wherever it passes', () => {
    for (const accent of GRID) {
      const { colours, missed } = deriveTheme({ ...base, accent });
      const strong = colours.get('accent-strong');
      if (missed.length === 0) expect(strong).toEqual(accent);
      else expect(strong, toHex(accent)).not.toEqual(accent);
    }
  });

  it.runIf(highContrast)(
    'finds the best fill where a hand-set text leaves no room for the aims',
    () => {
      // Text of the wrong side: 7:1 on the fill and 4.5:1 of the fill on the surfaces exclude each other.
      const text: Oklch = name === 'high-contrast' ? [0, 0, 0] : [1, 0, 0];
      const accent = roundColour(fromHex('#0f766e')!.colour) as Oklch;
      const theme = { ...base, accent, hand: new Map([['accent-contrast', text]]) };
      const { colours, pairs } = deriveTheme(theme);
      expect(pairs.filter(({ min, ratio }) => ratio < min)).toEqual([]);
      const others = pairs.flatMap(({ aim, bg, fg }) => {
        if (fg === 'accent-strong') return [{ aim, colour: colours.get(bg) }];
        return bg === 'accent-strong' ? [{ aim, colour: colours.get(fg) }] : [];
      });
      const score = (fill: Oklch) =>
        Math.min(...others.map(({ aim, colour }) => contrastRatio(fill, colour) / aim));
      const found = score(colours.get('accent-strong'));
      expect(found).toBeLessThan(1);
      for (let step = 0; step <= 100; step++) {
        expect(score(fitSrgb([step / 100, accent[1], accent[2]]))).toBeLessThan(found + 0.01);
      }
    }
  );

  it('suggests a color that passes for one set by hand that does not', () => {
    const names = [...new Set(PAIRS.flatMap(({ bg, fg }) => [bg, fg]))];
    let suggested = 0;
    for (const token of names) {
      // A mid grey misses 4.5:1 or 3:1 somewhere for most tokens; the hue has to stay for the others.
      for (const hex of ['#808080', '#c06020', '#2060c0', '#ffffff', '#000000']) {
        const hand = new Map([[token, roundColour(fromHex(hex)!.colour) as Oklch]]);
        const theme = { ...base, hand, accent: GRID[300] };
        const result = deriveTheme(theme);
        for (const failure of explainFailures(theme, result)) {
          expect(failure.name).toBe(token);
          if (failure.nearest === undefined) continue;
          suggested += 1;
          const colour = roundColour(fromHex(failure.nearest)!.colour) as Oklch;
          const next = deriveTheme({ ...theme, hand: new Map([[token, colour]]) });
          const missed = next.pairs.filter(({ min, ratio }) => ratio < min);
          expect(missed, `${token}: ${hex}, then ${failure.nearest}`).toEqual([]);
        }
      }
    }
    expect(suggested).toBeGreaterThan(20);
  });
});

describe('statebloom-theme', () => {
  let cwd: string;

  beforeEach(() => {
    cwd = mkdtempSync(join(tmpdir(), 'statebloom-theme-'));
  });
  afterEach(() => {
    rmSync(cwd, { force: true, recursive: true });
  });

  function run(...argv: string[]) {
    const out: string[] = [];
    const err: string[] = [];
    const code = runThemeCli(argv, {
      cwd,
      err: (line: string) => err.push(line),
      out: (line: string) => out.push(line),
    });
    return { code, err: err.join('\n'), out: out.join('\n') };
  }

  const css = (file = 'theme.css') => readFileSync(join(cwd, file), 'utf8');
  function save(name: string, content: unknown): string {
    writeFileSync(join(cwd, name), JSON.stringify(content));
    return name;
  }
  /** The value of a property in the block that starts with `selector`. */
  function valueOf(name: string, selector = ":where([data-theme='dark'])"): string | undefined {
    const block = css().split(`${selector} {`)[1]?.split('}')[0];
    return new RegExp(`${name}: ([^;]+);`).exec(block ?? '')?.[1];
  }

  it('reads one file per mode, aliases, a font and a radius, in the form of a Figma export', () => {
    const { code, err, out } = run(
      fixture('figma.light.json'),
      `--dark=${fixture('figma.dark.json')}`,
      '--accent=color.brand.primary',
      '--neutral=color.gray',
      '--font=font.body',
      '--heading-font=font.heading',
      '--radius=radius-default'
    );
    expect([code, err]).toEqual([0, '']);
    const [, light, dark, highContrast, darkHighContrast] = out.split(
      /^(?:light|dark|high-contrast|dark-high-contrast)$/m
    );
    // Both dark modes take the dark file.
    expect(light).toContain('accent: #2563eb is --sb-accent-strong as it is');
    expect(highContrast).toContain('#2563eb');
    expect(dark).toContain('accent: #60a5fa is --sb-accent-strong as it is');
    expect(darkHighContrast).toContain('#60a5fa');
    expect(css()).toContain("--sb-font-body: 'Source Sans 3', sans-serif;");
    expect(css()).toContain("--sb-font-heading: 'Fraunces', sans-serif;");
    // The proportions of the shipped radii.
    expect(css().match(/--sb-radius-\w+: [^;]+/g)).toEqual([
      '--sb-radius-sm: 2.4px',
      '--sb-radius-md: 4px',
      '--sb-radius-lg: 6.4px',
      '--sb-radius-xl: 9.6px',
    ]);
  });

  it('says from what to what a color was changed, and for which pair', () => {
    const { code, out } = run(fixture('hex.json'), '--accent', 'color.brand.primary');
    expect(code).toBe(0);
    const changed =
      /^light\n {2}accent: #ffd500 is changed to (#[\da-f]{6}) for --sb-accent-strong\. With --sb-surface-muted it has (\d\.\d\d):1, needs 3:1, and now has (\d\.\d\d):1/.exec(
        out
      );
    expect(changed).not.toBeNull();
    const muted = shipped('light').get('surface-muted');
    const ratio = (hex: string) => contrastRatio(fromHex(hex)!.colour, muted);
    expect(ratio('#ffd500')).toBeCloseTo(Number(changed![2]), 1);
    expect(ratio(changed![1]!)).toBeCloseTo(Number(changed![3]), 1);
    expect(out).toMatch(/^dark\n {2}accent: #ffd500 is --sb-accent-strong as it is\./m);
  });

  it('prints what its docs page shows', () => {
    const page = readFileSync(
      new URL('../../site/src/pages/brand-theme.astro', import.meta.url),
      'utf8'
    );
    const [report, failure] = [...page.matchAll(/lang="text" code=\{`([^`]+)`\}/g)].map(
      ([, sample]) => sample!
    );
    const yellow = { $type: 'color', $value: '#ffd500' };
    const plain = save('plain.json', { brand: yellow });
    expect(run(plain, '--accent', 'brand').out).toContain(report);
    const own = save('brand.json', { brand: yellow, sb: { accent: { strong: yellow } } });
    expect(run(own, '--accent', 'brand').err).toContain(failure);
  });

  it('fits a Display P3 color into sRGB and says so', () => {
    const { code, out } = run(fixture('display-p3.json'), '--accent', 'color.brand.primary');
    expect(code).toBe(0);
    expect(out).toMatch(/display-p3 0 0\.8 0\.4 is outside sRGB.*It becomes #[\da-f]{6}/);
  });

  it('exits with 1 for a color set by hand that misses, and passes with the color it names', () => {
    const brand = (strong: string) =>
      save('brand.json', {
        brand: { $type: 'color', $value: '#0f766e' },
        sb: { accent: { $type: 'color', strong: { $value: strong } } },
      });
    // Too light for the light surfaces, right for the dark ones.
    const failed = run(brand('#ffd500'), '--accent', 'brand');
    expect(failed.code).toBe(1);
    expect(() => css()).toThrow();
    const line = failed.err.split('\n').find((one) => one.startsWith('light: '));
    expect(line).toMatch(
      /^light: --sb-accent-strong on --sb-app-bg is 1\.\d\d:1, needs 3:1\. brand\.json: sb\.accent\.strong sets --sb-accent-strong to #ffd500\. The nearest color of its hue that passes is #[\da-f]{6}\.$/
    );
    const nearest = /passes is (#[\da-f]{6})/.exec(line!)![1]!;
    const { err } = run(brand(nearest), '--accent', 'brand');
    expect(err).not.toMatch(/^light:/m);
  });

  it('says when a hand-set color stays under the aim of high contrast, and does not fail', () => {
    const brand = { $type: 'color', $value: '#0f766e' };
    const grey = { $type: 'color', $value: '#808080' };
    const strong = save('strong.json', { brand, sb: { accent: { strong: grey } } });
    const { code, out } = run(strong, '--accent', 'brand');
    expect(code).toBe(0);
    const [normal, highContrast] = out.split(/^high-contrast$/m);
    expect(normal).not.toContain('aim');
    expect(highContrast).toMatch(
      /--sb-accent-strong: set by the file, stays under the aim of 7:1 with \d\.\d\d:1 against --sb-accent-contrast/
    );
    const black = { $type: 'color', $value: '#000000' };
    const text = save('text.json', { brand, sb: { accent: { contrast: black } } });
    expect(run(text, '--accent', 'brand', '--dark', strong).out).toMatch(
      /--sb-accent-strong: the best found beside the colors the file sets, stays under the aim of 4\.5:1/
    );
  });

  it('lets a color of the file win over the derived one, in the mode of its file only', () => {
    const color = (value: string) => ({ $type: 'color', $value: value });
    const light = save('light.json', { brand: color('#0f766e') });
    const dark = save('dark.json', {
      brand: color('#0f766e'),
      structural: { 'sb-surface': color('#101418') },
    });
    expect(run(light, '--dark', dark, '--accent', 'brand').code).toBe(0);
    expect(
      toHex(
        valueOf('--sb-surface')!
          .match(/[\d.]+/g)!
          .map(Number)
      )
    ).toBe('#101418');
    // The light modes keep the shipped value: each block has every token that one of them sets.
    expect(valueOf('--sb-surface', ":where([data-theme='high-contrast'])")).toBe('oklch(1 0 0)');
  });

  it('takes an edited copy of tokens.json, with its values per mode', () => {
    const edited = structuredClone(tokens);
    edited['sb-accent'].strong.$extensions['app.statebloom.themes'].dark = '#7dd3fc';
    const { code, err } = run(save('tokens.json', edited));
    expect([code, err]).toEqual([0, '']);
    expect(
      toHex(
        valueOf('--sb-accent-strong')!
          .match(/[\d.]+/g)!
          .map(Number)
      )
    ).toBe('#7dd3fc');
    expect(css()).not.toContain('--sb-focus-ring');
  });

  it('warns when the accent has the hue of danger', () => {
    const file = save('brand.json', { brand: { $type: 'color', $value: '#dc2626' } });
    const { code, out } = run(file, '--accent', 'brand');
    expect(code).toBe(0);
    expect(out).toContain('Warning: the accent has the hue of --sb-danger-strong (light');
    expect(run(fixture('hex.json'), '--accent', 'color.brand.primary').out).not.toContain(
      'Warning'
    );
  });

  it.each([
    [`Evil"; } body { color: red`],
    [`It's } </style><script>alert(1)</script>`],
    [`back\\slash \\22 */`],
  ])('keeps the font name %s inside its string', (name) => {
    const file = save('brand.json', { type: { $type: 'fontFamily', $value: [name] } });
    expect(run(file, '--font', 'type').code).toBe(0);
    const rule =
      /^:where\(:root\) \{\n {2}--sb-font-body: '([^'"{}<>\n]*)', sans-serif;\n\}\n$/m.exec(css());
    expect(rule, css()).not.toBeNull();
    const read = rule![1]!.replaceAll(/\\([\da-f]+) /g, (_, code: string) =>
      String.fromCodePoint(Number.parseInt(code, 16))
    );
    expect(read).toBe(name);
  });

  const color = (value: unknown) => ({ color: { brand: { $type: 'color', $value: value } } });
  const srgb = (components: unknown) => ({ colorSpace: 'srgb', components });
  it.each([
    ['a color name', color('red'), /color\.brand: "red" is not a color/],
    ['CSS in a color', color('#fff; } body {'), /color\.brand: .* is not a color/],
    [
      'another color space',
      color({ colorSpace: 'lab', components: [50, 0, 0] }),
      /color\.brand: the color space "lab"/,
    ],
    [
      'an inherited key as space',
      color({ colorSpace: 'constructor', components: [0, 0, 0] }),
      /color\.brand: the color space/,
    ],
    [
      'text for a channel',
      color(srgb(['1', 0, 0])),
      /color\.brand: components must be three numbers/,
    ],
    ['a channel out of range', color(srgb([255, 0, 0])), /color\.brand: components must be/],
    ['a translucent color', color('#0f766e80'), /color\.brand: the color is translucent/],
    [
      'the form of an older plugin',
      { color: { brand: { type: 'color', value: '#0f766e' } } },
      /color\.brand: this is the form of an older plugin/,
    ],
    [
      'an alias to another file',
      color('{blue.600}'),
      /color\.brand: its alias points at blue\.600, which is not in this file/,
    ],
    [
      'aliases in a circle',
      { color: { brand: { $value: '{a}' } }, a: { $value: '{color.brand}' } },
      /color\.brand: the aliases go in a circle/,
    ],
    [
      'a token of another type',
      { color: { brand: { $type: 'number', $value: 3 } } },
      /color\.brand: this is a "number" token, not a color/,
    ],
    [
      'a token that is not there',
      { color: { other: { $value: '#000' } } },
      /has no token color\.brand\. It has color\.other/,
    ],
    [
      'a misspelled StateBloom token',
      { ...color('#0f766e'), sb: { accnt: { $value: '#000' } } },
      /sb\.accnt: there is no StateBloom token --sb-accnt/,
    ],
    [
      'a token it does not write',
      { ...color('#0f766e'), 'sb-target': { min: { $value: '3px' } } },
      /sb-target\.min: this command writes colors, fonts and radii/,
    ],
  ])('refuses %s and names the token', (_, content, message) => {
    const { code, err } = run(save('brand.json', content), '--accent', 'color.brand');
    expect(code).toBe(2);
    expect(err).toMatch(message);
    expect(() => css()).toThrow();
  });

  it.each([
    [['--radius', '8px; }'], /--radius: "8px; }" is not a length/],
    [['--radius', '9999px'], /is too much/],
    [['--radius', 'radius.md'], /has no token radius\.md/],
    [['--font', 'color.brand.primry'], /has no token color\.brand\.primry/],
    [['--font', 'a\nb'], /--font: .* is not a font name/],
    [[], /There is nothing to write/],
    [['--acent', 'x'], /--acent/],
    [['other.json'], /One file at a time/],
  ])('refuses the options %j', (options, message) => {
    const { code, err } = run(fixture('hex.json'), ...options);
    expect(code).toBe(2);
    expect(err).toMatch(message);
  });

  it('reads a JSON Pointer reference and a type from a group', () => {
    const file = save('brand.json', {
      base: { $type: 'color', teal: { $value: '#0f766e' } },
      brand: { $ref: '#/base/teal' },
    });
    expect(run(file, '--accent', 'brand').out).toContain('#0f766e is --sb-accent-strong as it is');
  });

  it('leaves a theme.css it did not write alone, and writes its own again', () => {
    const args = [fixture('hex.json'), '--accent', 'color.brand.primary'];
    writeFileSync(join(cwd, 'theme.css'), '/* mine */');
    expect(run(...args).err).toMatch(/theme\.css is there already.*--out/);
    expect(css()).toBe('/* mine */');
    expect(run(...args, '--out', 'theme.css').code).toBe(0);
    expect(run(...args).code).toBe(0);
  });

  it('exits with 2 and one message when theme.css cannot be read', () => {
    mkdirSync(join(cwd, 'theme.css'));
    const { code, err } = run(fixture('hex.json'), '--accent', 'color.brand.primary');
    expect(code).toBe(2);
    expect(err.match(/^statebloom-theme: .*$/gm)).toEqual([
      expect.stringMatching(/^statebloom-theme: theme\.css cannot be written: EISDIR/),
    ]);
  });

  it('takes a shipped token that a tool wrote with its keys in another order', () => {
    const file = save('brand.json', {
      brand: { $type: 'color', $value: '#0f766e' },
      'sb-target': { min: { $type: 'dimension', $value: { unit: 'px', value: 24 } } },
    });
    expect(tokens['sb-target'].min.$value).toEqual({ unit: 'px', value: 24 });
    const { code, err } = run(file, '--accent', 'brand');
    expect([code, err]).toEqual([0, '']);
  });

  it('prints no control character of the file', () => {
    const file = save('brand.json', { '\u001B[2Jbrand': { $value: '#0f766e' } });
    const { err } = run(file, '--accent', 'x');
    expect(err).toContain('brand');
    expect(err).not.toContain('\u001B');
  });
});
