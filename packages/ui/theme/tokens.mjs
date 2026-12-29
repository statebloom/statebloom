// What tokens.json means and how a token is written as CSS. scripts/gen-ui-tokens.mjs writes tokens.css
// with it, and `statebloom-theme` a brand's theme, so both have the same names, selectors and values.

/** The extension of a colour token that holds its value for each theme besides light. */
export const THEMES_EXTENSION = 'app.statebloom.themes';
const TAILWIND_EXTENSION = 'app.statebloom.tailwind';

/** One step of Tailwind's `--spacing` at its default, in rem. */
export const SPACING_STEP = 0.25;

/**
 * The themes besides light. Every literal colour token carries a value for each. The media blocks
 * are written in this order and are equally specific, so a later one wins where several match:
 * dark plus "increase contrast" gets dark-high-contrast.
 */
export const THEMES = [
  { name: 'dark', colorScheme: 'dark', media: '(prefers-color-scheme: dark)' },
  { name: 'high-contrast', colorScheme: 'light', media: '(prefers-contrast: more)' },
  {
    name: 'dark-high-contrast',
    colorScheme: 'dark',
    media: '(prefers-color-scheme: dark) and (prefers-contrast: more)',
  },
];

/** The themes in the order the docs list them: light first, then the `THEMES` entries. */
export const THEME_NAMES = ['light', ...THEMES.map(({ name }) => name)];

const LIGHT_SELECTOR = ":where(:root, [data-theme='light'], [data-theme='system'])";
export const STATIC_SELECTOR = ':where(:root)';
const SYSTEM_SELECTOR = ":where(:root:not([data-theme]), [data-theme='system'])";
const PRINT_SELECTOR = ':where(:root, [data-theme])';

const FLAG_DEFAULTS = {
  prefix: true,
  rootVar: true,
  bridge: true,
  theme: false,
  density: false,
};
/** The `app.statebloom.tailwind` fields a single token may carry. */
const TOKEN_FLAGS = new Set(['follow', 'spacing']);

/**
 * @param {{ value?: unknown, unit?: unknown } | undefined} length
 * @param {number} steps
 */
const isSpacingSteps = ({ value, unit } = {}, steps) =>
  unit === 'rem' && value === steps * SPACING_STEP;

/**
 * Flatten tokens.json into its tokens, in file order:
 * `{ path, name, key, type, token, flags, follow, spacing, groupDescription }`. `name` is the CSS name without `--`:
 * the group and token keys joined by `-`, with no group segment under `prefix: false` and no token
 * segment for `$root`. `groupDescription` is set on a group's first token only.
 */
export function flattenTokens(tokens) {
  const list = [];
  for (const [groupKey, group] of Object.entries(tokens)) {
    if (groupKey.startsWith('$')) continue;
    const extension = group.$extensions?.[TAILWIND_EXTENSION] ?? {};
    for (const key of Object.keys(extension)) {
      if (!(key in FLAG_DEFAULTS)) {
        throw new Error(`${groupKey}: unknown ${TAILWIND_EXTENSION} field "${key}"`);
      }
    }
    const flags = { ...FLAG_DEFAULTS, ...extension };
    if (flags.theme && flags.rootVar) {
      throw new Error(`${groupKey}: a theme: true group also needs rootVar: false`);
    }
    if (flags.density && (flags.rootVar || flags.bridge)) {
      throw new Error(`${groupKey}: a density: true group needs rootVar: false and bridge: false`);
    }
    let groupDescription = group.$description;
    for (const [key, token] of Object.entries(group)) {
      // `$root` is DTCG's one `$`-prefixed token: the group's own value.
      if (key.startsWith('$') && key !== '$root') continue;
      const path = `${groupKey}.${key}`;
      if (token === null || typeof token !== 'object' || !('$value' in token)) {
        throw new Error(`${path}: nested groups are not supported; give it a $value`);
      }
      const type = token.$type ?? group.$type;
      if (type === undefined) throw new Error(`${path}: no $type on the token or its group`);
      const segments = [flags.prefix ? groupKey : null, key === '$root' ? null : key];
      const name = segments.filter((segment) => segment !== null).join('-');
      const tokenFlags = token.$extensions?.[TAILWIND_EXTENSION] ?? {};
      for (const flag of Object.keys(tokenFlags)) {
        if (!TOKEN_FLAGS.has(flag)) {
          throw new Error(`${path}: unknown token-level ${TAILWIND_EXTENSION} field "${flag}"`);
        }
      }
      const follow = tokenFlags.follow === true;
      if (flags.rootVar && !flags.theme && !name.startsWith('sb-')) {
        throw new Error(`${path}: --${name} goes on :root, so its name must start with "sb-"`);
      }
      const { spacing } = tokenFlags;
      if (spacing !== undefined && !isSpacingSteps(token.$value, spacing)) {
        throw new Error(`${path}: spacing: ${spacing} is not its $value, ${spacing} × 0.25rem`);
      }
      list.push({ path, name, key, type, token, flags, follow, spacing, groupDescription });
      groupDescription = undefined;
    }
  }
  const names = new Set();
  for (const { path, name } of list) {
    if (names.has(name)) throw new Error(`${path}: CSS name --${name} is already taken`);
    names.add(name);
  }
  return list;
}

const ALIAS = /^\{([^{}]+)\}$/;

/** The token an alias `$value` points at, or `undefined` for a literal. */
export function aliasTarget(entry, byPath) {
  const { $value } = entry.token;
  if (typeof $value !== 'string') return undefined;
  const match = ALIAS.exec($value);
  if (match === null) {
    throw new Error(`${entry.path}: "${$value}" is neither a literal nor an alias`);
  }
  const target = byPath.get(match[1]);
  if (target === undefined) {
    throw new Error(`${entry.path}: alias target ${match[1]} does not exist`);
  }
  if (target.type !== entry.type) {
    throw new Error(`${entry.path}: a ${entry.type} cannot alias ${target.path}, a ${target.type}`);
  }
  return target;
}

/**
 * The raw DTCG value of `entry` in `theme` ('light' or a `THEMES` name), aliases followed.
 * A literal colour must carry every theme; any other literal is theme-independent.
 */
export function rawValue(entry, theme, byPath, seen = new Set()) {
  if (seen.has(entry.path)) throw new Error(`${entry.path}: alias cycle`);
  seen.add(entry.path);
  const target = aliasTarget(entry, byPath);
  if (target !== undefined) return rawValue(target, theme, byPath, seen);
  const themed = entry.token.$extensions?.[THEMES_EXTENSION];
  if (entry.type !== 'color') {
    if (themed !== undefined) throw new Error(`${entry.path}: only colours vary per theme`);
    return entry.token.$value;
  }
  for (const { name } of THEMES) {
    if (themed?.[name] === undefined) {
      throw new Error(`${entry.path}: no "${name}" value in $extensions["${THEMES_EXTENSION}"]`);
    }
  }
  for (const name of Object.keys(themed)) {
    if (!THEMES.some((known) => known.name === name)) {
      throw new Error(`${entry.path}: unknown theme "${name}" in ${THEMES_EXTENSION}`);
    }
  }
  return theme === 'light' ? entry.token.$value : themed[theme];
}

/** A number as CSS writes it, rounded to 4 places to drop float noise (20.000000000000004). */
export const num = (n) => String(Math.round(n * 1e4) / 1e4);

export function cssColor(color, path) {
  const alpha = color.alpha === undefined || color.alpha === 1 ? '' : ` / ${num(color.alpha)}`;
  if (color.colorSpace === 'oklch') return `oklch(${color.components.map(num).join(' ')}${alpha})`;
  if (color.colorSpace === 'srgb') {
    return `rgb(${color.components.map((c) => num(c * 255)).join(' ')}${alpha})`;
  }
  throw new Error(`${path}: colour space "${color.colorSpace}" is not supported`);
}

function cssDimension({ value, unit }, { zeroless = false } = {}) {
  return zeroless && value === 0 ? '0' : `${num(value)}${unit}`;
}

/** The families that are CSS keywords, or that a platform knows only without quotes. */
const FONT_KEYWORD =
  /^(?:serif|sans-serif|monospace|cursive|fantasy|math|emoji|fangsong|system-ui|ui-(?:serif|sans-serif|monospace|rounded)|-apple-system|BlinkMacSystemFont)$/;

export const isFontKeyword = (family) => FONT_KEYWORD.test(family);

/**
 * A name as a CSS string. Everything but letters, digits, spaces and `. _ -` is a CSS escape, so a
 * quote or a brace cannot end the declaration, and `</style>` cannot end a `<style>` element.
 */
const cssString = (text) =>
  `'${text.replaceAll(/[^\p{L}\p{M}\p{N} ._-]/gu, (c) => `\\${c.codePointAt(0).toString(16)} `)}'`;

const cssFontFamily = (value) =>
  [value]
    .flat()
    .map((family) => (isFontKeyword(family) ? family : cssString(family)))
    .join(', ');

function cssShadowLayer(layer, path) {
  if (layer.inset) throw new Error(`${path}: inset shadows are not supported`);
  const lengths = [layer.offsetX, layer.offsetY, layer.blur, layer.spread];
  const css = lengths.map((length) => cssDimension(length, { zeroless: true }));
  return [...css, cssColor(layer.color, path)].join(' ');
}

export function cssValue(type, value, path) {
  switch (type) {
    case 'color':
      return cssColor(value, path);
    case 'dimension':
    case 'duration':
      return cssDimension(value);
    case 'number':
      return num(value);
    case 'fontFamily':
      return cssFontFamily(value);
    case 'cubicBezier':
      return `cubic-bezier(${value.map(num).join(', ')})`;
    case 'shadow':
      return (Array.isArray(value) ? value : [value])
        .map((layer) => cssShadowLayer(layer, path))
        .join(', ');
    default:
      throw new Error(`${path}: $type "${type}" is not supported`);
  }
}

/** A rule block: `selector { … }`, indented `depth` levels. */
export function block(selector, lines, depth = 0) {
  const pad = '  '.repeat(depth);
  return [`${pad}${selector} {`, ...lines.map((line) => `${pad}  ${line}`), `${pad}}`].join('\n');
}

export const mediaBlock = (query, selector, lines) =>
  `@media ${query} {\n${block(selector, lines, 1)}\n}`;

/** The light theme, which is also what an element has with no theme pinned and no OS preference. */
export const lightBlock = (lines) => block(LIGHT_SELECTOR, lines);

/**
 * Each theme of `THEMES` pinned by `data-theme`, then each as the OS picks it. `linesOf(theme)` gives
 * the declarations. All selectors have zero specificity: the blocks go after the light one, in order.
 */
export const themeBlocks = (linesOf) => [
  ...THEMES.map((theme) => block(`:where([data-theme='${theme.name}'])`, linesOf(theme))),
  ...THEMES.map((theme) => mediaBlock(theme.media, SYSTEM_SELECTOR, linesOf(theme))),
];

/** The light declarations for every element on paper, whatever its theme. Goes last. */
export const printBlock = (lines) => mediaBlock('print', PRINT_SELECTOR, lines);

/**
 * Every opaque oklch colour custom property of `theme` ('light' or a `THEMES` name), as
 * `Map<name, [l, c, h]>` keyed by the CSS name without `--`.
 */
export function themeColours(tokens, theme) {
  const entries = flattenTokens(tokens);
  const byPath = new Map(entries.map((entry) => [entry.path, entry]));
  const colours = new Map();
  for (const entry of entries) {
    if (entry.type !== 'color' || !entry.flags.rootVar) continue;
    const colour = rawValue(entry, theme, byPath);
    if (colour.colorSpace === 'oklch' && (colour.alpha ?? 1) === 1) {
      colours.set(entry.name, colour.components);
    }
  }
  return colours;
}

/**
 * The colours of `theme` as a function of the name the utility classes use (`accent-strong`), which
 * is how the pairs of `pairs.mjs` are written.
 */
export function colourLookup(tokens, theme) {
  const colours = themeColours(tokens, theme);
  return (name) => {
    const found = colours.get(`sb-${name}`);
    if (found === undefined) throw new Error(`no opaque --sb-${name} in ${theme}`);
    return found;
  };
}
