// `statebloom-theme <file> --accent <token>`: writes a brand's theme as CSS from its token file and prints
// what became of the brand's colours. It runs with Node alone. packages/ui/README.md § A brand theme from a
// file has the options. `bin/statebloom-theme.mjs` is the one caller.
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { URL } from 'node:url';
import { isDeepStrictEqual, parseArgs } from 'node:util';
import {
  messageOf,
  parseFonts,
  parseLength,
  readBrandFile,
  ThemeInputError,
} from './brand-file.mjs';
import { toHex } from './colour.mjs';
import { deriveTheme, explainFailures } from './derive.mjs';
import { PAIRS } from './pairs.mjs';
import {
  block,
  cssColor,
  cssValue,
  flattenTokens,
  isFontKeyword,
  lightBlock,
  printBlock,
  rawValue,
  STATIC_SELECTOR,
  themeBlocks,
  themeColours,
  THEME_NAMES,
} from './tokens.mjs';

const USAGE = `Usage: statebloom-theme <file> --accent <token> [options]

Writes the theme of a brand from its design tokens (DTCG JSON), for light, dark and both high-contrast modes,
and prints what became of its colors. Load the CSS after @statebloom/ui/styles.css or tokens.css.

  --accent <token>                The brand color: the path of its token, such as color.brand.primary
  --neutral <token>               A gray that tints surfaces, borders and text
  --font <token or name>          The font of the page
  --heading-font <token or name>  The font of headings, if it is another one
  --radius <token or length>      The corner of a button or field, at most 24px
  --dark <file>                   The file of the dark mode
  --high-contrast <file>          The file of the high-contrast mode
  --dark-high-contrast <file>     The file of the dark high-contrast mode
  --out <file>                    Where the CSS goes (default: theme.css)

Exits with 1 when a color the file sets for a StateBloom token misses its contrast, and with 2 when it
cannot read the options or a file.`;

const text = /** @type {const} */ ({ multiple: false, type: 'string' });
const OPTIONS = /** @type {const} */ ({
  accent: text,
  dark: text,
  'dark-high-contrast': text,
  font: text,
  'heading-font': text,
  help: { short: 'h', type: 'boolean' },
  'high-contrast': text,
  neutral: text,
  out: text,
  radius: text,
});

const DEFAULT_OUT = 'theme.css';
const BANNER =
  '/* Written by statebloom-theme (@statebloom/ui). Run it again instead of editing this. */';

/** The largest `--radius`: above it a text area and a card lose the corners of their content. */
const MAX_RADIUS = { px: 24, rem: 1.5 };

/** How near the hue of the accent may come to that of danger, in degrees, before the report says so. */
const DANGER_HUE = 25;

/** How many token names a line of the report lists. */
const MAX_NAMES = 6;

const PAIRED = new Set(PAIRS.flatMap(({ bg, fg }) => [bg, fg]));

/** A ratio rounded down, so that a miss never reads as its minimum. */
const ratioText = (ratio) => `${(Math.floor(ratio * 100) / 100).toFixed(2)}:1`;

const pairText = ({ bg, fg, min, ratio }) =>
  `--sb-${fg} on --sb-${bg} is ${ratioText(ratio)}, needs ${min}:1`;

/** What a pair has to reach: its minimum, or the higher aim of a high-contrast mode. */
const goalText = ({ aim, min }) => (aim > min ? `the aim is ${aim}:1` : `needs ${min}:1`);

/** The tokens of the package, by path and by CSS name, with what the theme of `mode` has for them. */
function packageTokens() {
  const json = JSON.parse(readFileSync(new URL('../tokens.json', import.meta.url), 'utf8'));
  const entries = flattenTokens(json);
  const byPath = new Map(entries.map((entry) => [entry.path, entry]));
  const byName = new Map(entries.map((entry) => [entry.name, entry]));
  return {
    colourNames: entries
      .filter(({ flags, type }) => type === 'color' && flags.rootVar)
      .map(({ name }) => name),
    css: (name, mode) => {
      const entry = byName.get(name);
      return entry.follow
        ? 'var(--sb-accent-strong)'
        : cssValue(entry.type, rawValue(entry, mode, byPath), entry.path);
    },
    /**
     * The package's token a path of the brand's file stands for: `sb-accent.strong` and `sb.accent.strong`
     * are `--sb-accent-strong`, and so is the path tokens.json has. Other names are the brand's own.
     */
    named: (path) => {
      const name = byPath.get(path)?.name ?? path.replaceAll('.', '-');
      if (!name.startsWith('sb-')) return undefined;
      const entry = byName.get(name);
      if (entry === undefined) {
        throw new ThemeInputError(
          `${path}: there is no StateBloom token --${name}. Correct the name (https://docs.statebloom.dev/tokens/ has all), or give your own token one that does not start with "sb".`
        );
      }
      return entry;
    },
    radii: ['sm', 'md', 'lg', 'xl'].map((step) => [
      `sb-radius-${step}`,
      byName.get(`sb-radius-${step}`).token.$value.value,
    ]),
    shipped: (mode) =>
      new Map(
        [...themeColours(json, mode)]
          .filter(([name]) => name !== 'sb-focus-ring')
          .map(([name, colour]) => [name.slice('sb-'.length), colour])
      ),
  };
}

/** The colours `file` sets for tokens of the package, as `Map<name, { alpha, colour, path, … }>`. */
function coloursByHand(file, mode, tokens) {
  const found = new Map();
  for (const path of file.paths()) {
    const entry = tokens.named(path);
    if (entry?.type !== 'color') continue;
    // An alias to the accent is what the ring has anyway, and it goes on following the accent.
    if (entry.follow) {
      const { alias } = file.resolve(path, mode);
      if (alias !== undefined && tokens.named(alias)?.name === 'sb-accent-strong') continue;
    }
    const read = file.colour(path, mode);
    const name = entry.name.slice('sb-'.length);
    if (read.alpha < 1 && PAIRED.has(name)) throw translucent(file, path);
    found.set(name, { ...read, path: `${file.label}: ${path}` });
  }
  return found;
}

const translucent = (file, path) =>
  new ThemeInputError(
    `${file.label}: ${path}: the color is translucent, so its contrast depends on what is behind it. Give it alpha 1.`
  );

function brandColour(file, path, mode) {
  if (path === undefined) return undefined;
  const read = file.colour(path, mode);
  if (read.alpha < 1) throw translucent(file, path);
  return read;
}

const withFallback = (names) => (isFontKeyword(names.at(-1)) ? names : [...names, 'sans-serif']);

/** A font option: the path of a token, or a name. What looks like a path is one, so a typo is no font. */
function fontOption(file, option, value) {
  const isPath =
    file.has(value) || /^[^\s.,]+(?:\.[^\s.,]+)+$/.test(value) || file.hasTop(value.split('.')[0]);
  return isPath ? file.fonts(value) : parseFonts(value, option);
}

/** The radii of all sizes, in the proportions of the package, from that of a control. */
function radiusOption(file, value, tokens) {
  const isLength = !file.has(value) && /^\.?\d/.test(value);
  const control = isLength ? parseLength(value, '--radius') : file.length(value);
  if (control.value > MAX_RADIUS[control.unit]) {
    throw new ThemeInputError(
      `--radius ${value}: ${control.value}${control.unit} is too much, because text areas and cards take it too. Give at most 24px (1.5rem).`
    );
  }
  const [, [, medium]] = tokens.radii;
  return tokens.radii.map(([name, shipped]) => [
    name,
    cssValue('dimension', { unit: control.unit, value: (control.value * shipped) / medium }),
  ]);
}

/** The fonts and radii: the same in every mode. `Map<CSS name, value>`, a token of the file over an option. */
function fixedValues(files, options, tokens) {
  const [light] = files;
  const values = new Map();
  const font = (names) => cssValue('fontFamily', withFallback(names));
  if (options.font !== undefined) {
    values.set('sb-font-body', font(fontOption(light, '--font', options.font)));
  }
  if (options['heading-font'] !== undefined) {
    const names = fontOption(light, '--heading-font', options['heading-font']);
    values.set('sb-font-heading', font(names));
  }
  if (options.radius !== undefined) {
    for (const [name, value] of radiusOption(light, options.radius, tokens))
      values.set(name, value);
  }
  const own = new Map();
  for (const file of files) {
    for (const path of file.paths()) {
      const entry = tokens.named(path);
      if (entry === undefined || entry.type === 'color') continue;
      const { name } = entry;
      const { alias, value } = file.resolve(path, 'light');
      if (entry.follow && alias !== undefined && tokens.named(alias)?.name === 'sb-font-body') {
        continue;
      }
      let css;
      if (entry.type === 'fontFamily') css = font(file.fonts(path));
      else if (name.startsWith('sb-radius-')) css = cssValue('dimension', file.length(path));
      else if (isDeepStrictEqual(value, entry.token.$value)) continue;
      else {
        throw new ThemeInputError(
          `${file.label}: ${path}: this command writes colors, fonts and radii. Set --${name} in your own CSS, and leave it out of the file.`
        );
      }
      if (own.has(name) && own.get(name) !== css) {
        throw new ThemeInputError(
          `${file.label}: ${path}: it has another value here than in the file of another mode. A font or radius is the same in every mode.`
        );
      }
      own.set(name, css);
    }
  }
  return new Map([...values, ...own]);
}

function renderCss(modes, fixed, tokens) {
  const names = tokens.colourNames.filter((name) =>
    modes.some(({ result }) => result.changed.has(name.slice('sb-'.length)))
  );
  const byMode = new Map(modes.map((mode) => [mode.name, mode]));
  const linesOf = ({ name: mode }) => {
    const { hand, result } = byMode.get(mode);
    return names.map((name) => {
      const short = name.slice('sb-'.length);
      const css = result.changed.has(short)
        ? cssColor({
            alpha: hand.get(short)?.alpha,
            colorSpace: 'oklch',
            components: result.colours.get(short),
          })
        : tokens.css(name, mode);
      return `--${name}: ${css};`;
    });
  };
  const light = linesOf({ name: 'light' });
  const blocks = [
    ...(names.length > 0 ? [lightBlock(light)] : []),
    ...(fixed.size > 0
      ? [
          block(
            STATIC_SELECTOR,
            [...fixed].map(([name, value]) => `--${name}: ${value};`)
          ),
        ]
      : []),
    ...(names.length > 0 ? [...themeBlocks(linesOf), printBlock(light)] : []),
  ];
  return `${BANNER}\n\n${blocks.join('\n\n')}\n`;
}

const outsideSrgb = ({ colour, source }) =>
  `${source} is outside sRGB, where contrast is computed. It becomes ${toHex(colour)}`;

/** What became of the brand's accent in one mode. */
function accentLine({ accent, hand, result }) {
  const token = '--sb-accent-strong';
  if (hand.has('accent-strong')) return `accent: not used for ${token}, which the file sets`;
  const from = toHex(accent.colour);
  const pairs = result.pairs.filter(({ fg }) => fg === 'accent-strong');
  const lowest = (list) => list.toSorted((x, y) => x.ratio / x.aim - y.ratio / y.aim)[0];
  const to = toHex(result.colours.get('accent-strong'));
  // A miss by less than a hex string can show is no change either.
  if (from === to) {
    const pair = lowest(pairs);
    return `accent: ${from} is ${token} as it is. Lowest contrast ${ratioText(pair.ratio)} on --sb-${pair.bg}, ${goalText(pair)}`;
  }
  const { aim, other, ratio } = lowest(result.missed);
  const now = result.pairs.find(
    ({ bg, fg }) =>
      (fg === 'accent-strong' && bg === other) || (bg === 'accent-strong' && fg === other)
  );
  const also = result.missed.length - 1;
  return (
    `accent: ${from} is changed to ${to} for ${token}. ` +
    `With --sb-${other} it has ${ratioText(ratio)}, ${goalText({ aim, min: now.min })}, and now has ${ratioText(now.ratio)}` +
    (also > 0 ? ` (${also} more ${also === 1 ? 'pair' : 'pairs'} missed too)` : '')
  );
}

/**
 * The pairs of a high-contrast mode that pass but stay under its aim: one line for each colour set by hand, and
 * one for each derived colour that a hand-set one leaves no room.
 */
function underAim({ hand, result }) {
  const lines = new Map();
  for (const { aim, bg, fg, min, ratio } of result.pairs) {
    if (ratio < min || ratio >= aim) continue;
    const name = [fg, bg].find((one) => hand.has(one)) ?? fg;
    if (!result.changed.has(name)) continue;
    const how = hand.has(name)
      ? 'set by the file'
      : 'the best found beside the colors the file sets';
    const other = name === fg ? bg : fg;
    const line = `--sb-${name}: ${how}, stays under the aim of ${aim}:1 with ${ratioText(ratio)} against --sb-${other}`;
    lines.set(name, [...(lines.get(name) ?? []), line]);
  }
  return [...lines.values()].map(([first, ...more]) =>
    more.length > 0 ? `${first} (${more.length} more)` : first
  );
}

function modeReport(mode) {
  const { accent, hand, name, neutral, result } = mode;
  const lines = [name];
  if (accent?.fitted) lines.push(`  accent: ${outsideSrgb(accent)}`);
  if (accent !== undefined) lines.push(`  ${accentLine(mode)}`);
  if (neutral !== undefined) {
    lines.push(`  neutral: ${toHex(neutral.colour)} gives surfaces, borders and text its hue`);
  }
  if (hand.size > 0) {
    const names = [...hand.keys()].map((one) => `--sb-${one}`);
    const rest = names.length - MAX_NAMES;
    const more = rest > 0 ? ` and ${rest} more` : '';
    lines.push(`  set by the file: ${names.slice(0, MAX_NAMES).join(', ')}${more}`);
  }
  for (const [one, value] of hand) {
    if (value.fitted) lines.push(`  --sb-${one}: ${outsideSrgb(value)}`);
  }
  const missed = result.pairs.filter(({ min, ratio }) => ratio < min).length;
  const under = result.pairs.filter(({ aim, ratio }) => ratio < aim).length;
  const aims = under === 0 ? 'and reach' : `and ${under} ${under === 1 ? 'stays' : 'stay'} under`;
  if (missed === 0) for (const line of underAim(mode)) lines.push(`  ${line}`);
  lines.push(
    missed === 0
      ? `  contrast: all ${result.pairs.length} pairs pass${mode.theme.highContrast ? `, ${aims} the aims of 7:1 for text and 4.5:1 for the rest` : ''}`
      : `  contrast: ${missed} of ${result.pairs.length} pairs miss their minimum`
  );
  return lines;
}

/** The modes in which the brand's accent has the hue of `danger`. */
const looksLikeDanger = (modes) =>
  modes
    .filter(({ result }) => {
      if (!result.changed.has('accent-strong')) return false;
      const [accent, danger] = ['accent-strong', 'danger-strong'].map((name) =>
        result.colours.get(name)
      );
      const turn = Math.abs(accent[2] - danger[2]);
      return accent[1] > 0.05 && Math.min(turn, 360 - turn) < DANGER_HUE;
    })
    .map(({ name }) => name);

function parseOptions(argv) {
  try {
    const { positionals, values } = parseArgs({
      allowPositionals: true,
      args: [...argv],
      options: OPTIONS,
    });
    const empty = Object.keys(values).find((key) => values[key] === '');
    if (empty !== undefined) throw new ThemeInputError(`--${empty} needs a value.`);
    if (!values.help && positionals.length !== 1) {
      throw new ThemeInputError(
        positionals.length === 0
          ? 'Name the file with your design tokens.'
          : `One file at a time: ${positionals.slice(1).join(' ')} is too much. The files of the other modes go with --dark, --high-contrast and --dark-high-contrast.`
      );
    }
    return { file: positionals[0], values };
  } catch (error) {
    if (!(error instanceof Error && 'code' in error)) throw error;
    if (!String(error.code).startsWith('ERR_PARSE_ARGS_')) throw error;
    throw new ThemeInputError(error.message);
  }
}

function build(argv, { cwd, err, out }) {
  const { file, values: options } = parseOptions(argv);
  if (options.help) {
    out(USAGE);
    return 0;
  }
  const opened = new Map();
  const open = (path) => {
    if (!opened.has(path)) {
      let content;
      try {
        content = readFileSync(resolve(cwd, path), 'utf8');
      } catch (error) {
        throw new ThemeInputError(`${path} cannot be read: ${messageOf(error)}`);
      }
      opened.set(path, readBrandFile(content, path));
    }
    return opened.get(path);
  };
  const paths = {
    light: file,
    dark: options.dark ?? file,
    'high-contrast': options['high-contrast'] ?? file,
    'dark-high-contrast': options['dark-high-contrast'] ?? options.dark ?? file,
  };
  const tokens = packageTokens();

  const modes = THEME_NAMES.map((name) => {
    const source = open(paths[name]);
    const accent = brandColour(source, options.accent, name);
    const neutral = brandColour(source, options.neutral, name);
    const hand = coloursByHand(source, name, tokens);
    const theme = {
      accent: accent?.colour,
      hand: new Map([...hand].map(([one, { colour }]) => [one, colour])),
      highContrast: name.endsWith('high-contrast'),
      neutral: neutral?.colour,
      shipped: tokens.shipped(name),
    };
    return { accent, hand, name, neutral, result: deriveTheme(theme), theme };
  });
  const fixed = fixedValues([...opened.values()], options, tokens);
  if (fixed.size === 0 && modes.every(({ result }) => result.changed.size === 0)) {
    throw new ThemeInputError(
      'There is nothing to write. Name your brand color with --accent, such as --accent color.brand.primary.'
    );
  }

  for (const mode of modes) for (const line of modeReport(mode)) out(line);
  if (fixed.size > 0) {
    out('every mode');
    for (const [name, value] of fixed) out(`  --${name}: ${value}`);
  }
  const danger = looksLikeDanger(modes);
  if (danger.length > 0) {
    out(
      `Warning: the accent has the hue of --sb-danger-strong (${danger.join(', ')}). A button that deletes can look like any other: check that its label says what it does.`
    );
  }

  const failures = modes.flatMap(({ hand, name, result, theme }) =>
    explainFailures(theme, result).map((pair) => {
      const { path, source } = hand.get(pair.name);
      const fix =
        pair.nearest === undefined
          ? `No color of its hue passes beside the other colors the file sets: change --sb-${pair.name === pair.fg ? pair.bg : pair.fg} too.`
          : `The nearest color of its hue that passes is ${pair.nearest}.`;
      return `${name}: ${pairText(pair)}. ${path} sets --sb-${pair.name} to ${source}. ${fix}`;
    })
  );
  if (failures.length > 0) {
    for (const failure of failures) err(failure);
    err('No CSS was written. Correct these colors, or leave them out to have them derived.');
    return 1;
  }

  const target = options.out ?? DEFAULT_OUT;
  const path = resolve(cwd, target);
  try {
    if (
      options.out === undefined &&
      existsSync(path) &&
      !readFileSync(path, 'utf8').startsWith(BANNER)
    ) {
      throw new ThemeInputError(
        `${target} is there already, and this command did not write it. Name a file with --out.`
      );
    }
    writeFileSync(path, renderCss(modes, fixed, tokens));
  } catch (error) {
    if (error instanceof ThemeInputError) throw error;
    throw new ThemeInputError(`${target} cannot be written: ${messageOf(error)}`);
  }
  out(`Wrote ${target}. Load it after @statebloom/ui/styles.css or tokens.css.`);
  return 0;
}

/** A name from the file must not move the cursor or color the terminal. */
const printable = (line) => line.replaceAll(/[^\P{C}\n]/gu, '\uFFFD');

/** Runs the command in `cwd` and returns its exit code. `out` and `err` take a line each. */
export function runThemeCli(argv, { cwd, err, out }) {
  const io = {
    cwd,
    err: (line) => err(printable(line)),
    out: (line) => out(printable(line)),
  };
  try {
    return build(argv, io);
  } catch (error) {
    if (!(error instanceof ThemeInputError)) throw error;
    io.err(`statebloom-theme: ${error.message}`);
    io.err('`statebloom-theme --help` lists the options.');
    return 2;
  }
}
