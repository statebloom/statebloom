#!/usr/bin/env node
// scripts/gen-ui-tokens.mjs
//
// Generates packages/ui/tokens.css from packages/ui/tokens.json, the single source of
// @statebloom/ui's design tokens. tokens.css is never edited by hand: change tokens.json and run
// `node scripts/gen-ui-tokens.mjs` (or `node scripts/check-statebloom-generated.mjs --write`, which
// runs this too). `node scripts/check-statebloom-generated.mjs` regenerates and fails when the
// committed tokens.css differs, so CI catches a hand edit or a forgotten regeneration.
//
// What tokens.css gets, in this order (packages/ui/README.md § Design tokens has the rationale):
//   - the light block on `:where(:root, [data-theme='light'], [data-theme='system'])`: every token
//     with `rootVar !== false` and no `theme: true`, aliases resolved to literals, except a token
//     marked `follow: true`, which is `var(--<target>)` in every block so it moves when the
//     target is overridden (`--sb-focus-ring: var(--sb-accent-strong)`);
//   - each other theme (`THEMES` below) twice, pinned by `data-theme` and inside its `prefers-*`
//     media query for an element with no theme pinned: the colour tokens only, with the value from
//     the token's `$extensions["app.statebloom.themes"][theme]`;
//   - `@theme inline`, the Tailwind bridge: `--color-<name>: var(--sb-<name>)` for every colour
//     token with `bridge !== false` (a `rootVar: false` alias points at its target's custom property),
//     and `--<name>: var(--<target>)` for a bridged `rootVar: false` alias of another type, whose
//     name is already a Tailwind key (`radius.control` → `--radius-control: var(--sb-radius-md)`);
//   - `@theme`: the tokens with `theme: true`, as literals (Tailwind theme keys such as
//     `--text-2xs`, `--shadow-raised`, `--z-index-toast`);
//   - `@media print`: the light colour values for every element, whatever the theme.
//
// Every custom property on `:root` starts with `--sb-`, so it cannot collide with a property of the
// page. tokens.json spells that name out and a `:root` token without the prefix fails here. The
// Tailwind colour keys and utility classes drop it (`--sb-surface` → `--color-surface`, `bg-surface`).
//
// It also stamps the WCAG 2 contrast of the pairs `button()` and `badge()` paint with, per theme,
// into the `<!-- generated:ui-token-contrast -->` region of guides/design_system_tokens.md, so the
// table always reports the shipped values.
//
// Dependency-free on purpose: the token format is DTCG 2025.10 and this script reads only the
// subset tokens.json uses (oklch and srgb colours, dimension, duration, number, cubicBezier,
// shadow, `{group.token}` aliases). Anything else fails here rather than emitting a wrong value.
import { readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseCliArgsOrExit } from './lib/cli-args.mjs';
import { isEntryPoint } from './lib/entry-point.mjs';
import { stampRegions } from './lib/statebloom-generated.mjs';

/** Repository-relative paths this generator reads and writes. */
export const UI_TOKENS_JSON = 'packages/ui/tokens.json';
export const UI_TOKENS_CSS = 'packages/ui/tokens.css';
export const UI_TOKENS_GUIDE = 'guides/design_system_tokens.md';
/** The committed files this generator writes. */
export const UI_TOKEN_ARTIFACTS = [UI_TOKENS_CSS, UI_TOKENS_GUIDE];

const THEMES_EXTENSION = 'app.statebloom.themes';
const TAILWIND_EXTENSION = 'app.statebloom.tailwind';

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

const LIGHT_SELECTOR = ":where(:root, [data-theme='light'], [data-theme='system'])";
const SYSTEM_SELECTOR = ":where(:root:not([data-theme]), [data-theme='system'])";
const PRINT_SELECTOR = ':where(:root, [data-theme])';

const BANNER = `/*
 * @statebloom/ui — design tokens. GENERATED FILE — DO NOT EDIT.
 *
 * Source:     packages/ui/tokens.json (DTCG 2025.10)
 * Regenerate: node scripts/gen-ui-tokens.mjs
 * Rationale, scope and usage: packages/ui/README.md § Design tokens
 *
 * Themes: set data-theme="light" | "dark" | "high-contrast" | "dark-high-contrast" | "system"
 * on <html> or on any element to theme its subtree. With no data-theme on <html>, or "system",
 * the OS preference decides: prefers-contrast: more with prefers-color-scheme: dark gives
 * dark-high-contrast, prefers-contrast: more alone high-contrast, prefers-color-scheme: dark
 * alone dark, else light. Every selector is zero-specificity, so your own :root overrides
 * always win. --sb-focus-ring is var(--sb-accent-strong) in every theme, so it follows an accent
 * override.
 * Print always uses the light tokens, whatever data-theme or the OS says.
 */
`;

const FLAG_DEFAULTS = { prefix: true, rootVar: true, bridge: true, theme: false };
/** The `app.statebloom.tailwind` fields a single token may carry. */
const TOKEN_FLAGS = new Set(['follow']);

/**
 * Flatten tokens.json into its tokens, in file order:
 * `{ path, name, type, token, flags, follow, groupDescription }`. `name` is the CSS name without `--`:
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
      list.push({ path, name, type, token, flags, follow, groupDescription });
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
function aliasTarget(entry, byPath) {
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
function rawValue(entry, theme, byPath, seen = new Set()) {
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
const num = (n) => String(Math.round(n * 1e4) / 1e4);

function cssColor(color, path) {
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

function cssShadowLayer(layer, path) {
  if (layer.inset) throw new Error(`${path}: inset shadows are not supported`);
  const lengths = [layer.offsetX, layer.offsetY, layer.blur, layer.spread];
  const css = lengths.map((length) => cssDimension(length, { zeroless: true }));
  return [...css, cssColor(layer.color, path)].join(' ');
}

function cssValue(type, value, path) {
  switch (type) {
    case 'color':
      return cssColor(value, path);
    case 'dimension':
    case 'duration':
      return cssDimension(value);
    case 'number':
      return num(value);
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
function block(selector, lines, depth = 0) {
  const pad = '  '.repeat(depth);
  return [`${pad}${selector} {`, ...lines.map((line) => `${pad}  ${line}`), `${pad}}`].join('\n');
}

/**
 * The custom property a `follow: true` token points at: its alias target, which must itself be a
 * `:root` custom property, or the `var()` would point at nothing.
 */
function followTarget(entry, byPath) {
  const target = aliasTarget(entry, byPath);
  if (target === undefined) throw new Error(`${entry.path}: follow: true needs an alias $value`);
  if (!target.flags.rootVar || target.flags.theme || !entry.flags.rootVar || entry.flags.theme) {
    throw new Error(`${entry.path}: follow: true needs both it and ${target.path} on :root`);
  }
  return target;
}

/** Render tokens.css from the parsed tokens.json. */
export function renderTokensCss(tokens) {
  const entries = flattenTokens(tokens);
  const byPath = new Map(entries.map((entry) => [entry.path, entry]));
  const value = (entry, theme) =>
    entry.follow
      ? `var(--${followTarget(entry, byPath).name})`
      : cssValue(entry.type, rawValue(entry, theme, byPath), entry.path);

  const rootVars = entries.filter(({ flags }) => flags.rootVar && !flags.theme);
  const themed = rootVars.filter(({ type }) => type === 'color');

  const light = ['color-scheme: light;'];
  for (const entry of rootVars) {
    if (entry.groupDescription !== undefined) light.push(`/* ${entry.groupDescription} */`);
    if (entry.token.$description !== undefined) light.push(`/* ${entry.token.$description} */`);
    light.push(`--${entry.name}: ${value(entry, 'light')};`);
  }

  const themeLines = ({ name, colorScheme }) => [
    `color-scheme: ${colorScheme};`,
    ...themed.map((entry) => `--${entry.name}: ${value(entry, name)};`),
  ];

  // A colour gets Tailwind's `--color-*` key. Any other bridged token is a `rootVar: false` alias
  // whose own name is already the Tailwind key (`radius.control` → `--radius-control`).
  const bridge = [];
  for (const entry of entries) {
    const { type, flags } = entry;
    if (!flags.bridge || flags.theme || (type !== 'color' && flags.rootVar)) continue;
    let source = entry;
    while (!source.flags.rootVar) {
      source = aliasTarget(source, byPath);
      if (source === undefined) {
        throw new Error(`${entry.path}: rootVar: false needs an alias to a token that has one`);
      }
    }
    const key = type === 'color' ? `color-${entry.name.replace(/^sb-/, '')}` : entry.name;
    bridge.push(`--${key}: var(--${source.name});`);
  }

  const theme = entries
    .filter(({ flags }) => flags.theme)
    .map((entry) => `--${entry.name}: ${value(entry, 'light')};`);

  const media = (query, lines) => `@media ${query} {\n${block(SYSTEM_SELECTOR, lines, 1)}\n}`;
  const print = block(PRINT_SELECTOR, themeLines({ name: 'light', colorScheme: 'light' }), 1);
  const blocks = [
    block(LIGHT_SELECTOR, light),
    ...THEMES.map((t) => block(`:where([data-theme='${t.name}'])`, themeLines(t))),
    ...THEMES.map((t) => media(t.media, themeLines(t))),
    block('@theme inline', bridge),
    block('@theme', theme),
    `@media print {\n${print}\n}`,
  ];
  return `${BANNER}\n${blocks.join('\n\n')}\n`;
}

// ── Contrast ─────────────────────────────────────────────────────────────────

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

/** OKLCH to linear sRGB, through OKLab with Björn Ottosson's published matrices. */
function linearSrgb([l, c, h]) {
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
function luminance(colour) {
  const [r, g, b] = linearSrgb(colour).map((channel) => Math.min(1, Math.max(0, channel)));
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

/** WCAG 2 contrast ratio of two OKLCH colours `[l, c, h]`. */
export function contrastRatio(x, y) {
  const [lighter, darker] = [luminance(x), luminance(y)].sort((p, q) => q - p);
  return (lighter + 0.05) / (darker + 0.05);
}

/** The tone families `button()` and `badge()` paint with, by the `tone` name they accept. */
const CONTRAST_TONES = [
  ['accent', 'accent'],
  ['neutral', 'neutral'],
  ['info', 'info'],
  ['success', 'success'],
  ['warning', 'warning'],
  ['destructive', 'danger'],
];

/** The pairs the table reports, as `[heading, (family) => [foreground, background]]`. */
const CONTRAST_COLUMNS = [
  ['Primary button text', (f) => [`${f}-contrast`, `${f}-strong`]],
  ['Primary button text, hovered', (f) => [`${f}-contrast`, `${f}-strong-hover`]],
  ['Primary button fill on `surface`', (f) => [`${f}-strong`, 'surface']],
  ['Badge and subtle button text', (f) => [`${f}-soft-text`, `${f}-soft`]],
  // A neutral outline or ghost button uses the plain app-fg text, not a tone colour.
  [
    'Outline and ghost button text on `surface`',
    (f) => [f === 'neutral' ? 'app-fg' : `${f}-soft-text`, 'surface'],
  ],
];

/** A Markdown table, padded the way the repository's formatter pads one. */
function markdownTable(header, rows) {
  const widths = header.map((cell, i) => Math.max(3, cell.length, ...rows.map((r) => r[i].length)));
  const line = (cells) => `| ${cells.map((cell, i) => cell.padEnd(widths[i])).join(' | ')} |`;
  return [line(header), line(widths.map((w) => '-'.repeat(w))), ...rows.map(line)].join('\n');
}

/** The surfaces a focus ring is drawn against (the ring offset is `surface`). */
export const FOCUS_RING_SURFACES = ['app-bg', 'surface', 'surface-muted'];

/** `[theme, colour(name)]` for light and every `THEMES` entry. */
function eachTheme(tokens) {
  return ['light', ...THEMES.map(({ name }) => name)].map((theme) => {
    const colours = themeColours(tokens, theme);
    // The pairs are written with the short names the utility classes use.
    const colour = (name) => {
      const found = colours.get(`sb-${name}`);
      if (found === undefined)
        throw new Error(`contrast table: no opaque --sb-${name} in ${theme}`);
      return found;
    };
    return [theme, colour];
  });
}

const ratio = (fg, bg) => `${contrastRatio(fg, bg).toFixed(2)}:1`;

/**
 * The per-theme WCAG 2 contrast tables stamped into guides/design_system_tokens.md: the text and
 * fill pairs `button()` and `badge()` use, then the focus ring against each surface.
 */
export function renderContrastTable(tokens) {
  const themes = eachTheme(tokens);
  const rows = [];
  for (const [theme, colour] of themes) {
    for (const [tone, family] of CONTRAST_TONES) {
      const ratios = CONTRAST_COLUMNS.map(([, pair]) => {
        const [fg, bg] = pair(family);
        return ratio(colour(fg), colour(bg));
      });
      rows.push([`\`${theme}\``, `\`${tone}\``, ...ratios]);
    }
  }
  const ringRows = themes.map(([theme, colour]) => [
    `\`${theme}\``,
    ...FOCUS_RING_SURFACES.map((surface) => ratio(colour('focus-ring'), colour(surface))),
  ]);
  return [
    markdownTable(['Theme', 'Tone', ...CONTRAST_COLUMNS.map(([heading]) => heading)], rows),
    'The focus ring (`--sb-focus-ring`) against the surfaces it is drawn on. It needs 3:1 (SC 1.4.11).',
    markdownTable(
      ['Theme', ...FOCUS_RING_SURFACES.map((surface) => `Focus ring on \`${surface}\``)],
      ringRows
    ),
  ].join('\n\n');
}

/** The themes in the order the docs list them: light first, then the `THEMES` entries. */
export const THEME_NAMES = ['light', ...THEMES.map(({ name }) => name)];

/**
 * Every colour token with its CSS colour in each theme, for the swatch page:
 * `[{ name, group, values: { [theme]: 'oklch(…)' } }]` in file order, `name` being the CSS name
 * without `--` and `group` the group key without `sb-`. Values go through the same conversion as `tokens.css`, so a swatch is the colour
 * the stylesheet paints. A `rootVar: false` alias (`destructive-*`) is listed too, resolved to its
 * target's value.
 */
export function colourMatrix(tokens) {
  const entries = flattenTokens(tokens);
  const byPath = new Map(entries.map((entry) => [entry.path, entry]));
  return entries
    .filter((entry) => entry.type === 'color')
    .map((entry) => ({
      name: entry.name,
      group: entry.path.split('.')[0].replace(/^sb-/, ''),
      values: Object.fromEntries(
        THEME_NAMES.map((theme) => [theme, cssColor(rawValue(entry, theme, byPath), entry.path)])
      ),
    }));
}

/** The tone families the docs show, as `[tone name, token family]`; `destructive` reads `danger-*`. */
export const TONE_FAMILIES = [
  ['neutral', 'neutral'],
  ['info', 'info'],
  ['success', 'success'],
  ['warning', 'warning'],
  ['destructive', 'danger'],
];

/** The slots every tone family carries, in the order the tone matrix lists them. */
export const TONE_SLOTS = [
  'soft',
  'soft-border',
  'soft-text',
  'strong',
  'strong-hover',
  'contrast',
];

/**
 * The tone matrix: for each theme and tone, the token family it reads and the WCAG 2 contrast of
 * the two pairs `button()` and `badge()` paint, `[{ theme, tone, family, primary, badge }]`
 * (`primary` is `-contrast` on `-strong`, `badge` is `-soft-text` on `-soft`).
 */
export function toneMatrix(tokens) {
  return eachTheme(tokens).flatMap(([theme, colour]) =>
    TONE_FAMILIES.map(([tone, family]) => ({
      theme,
      tone,
      family,
      primary: contrastRatio(colour(`${family}-contrast`), colour(`${family}-strong`)),
      badge: contrastRatio(colour(`${family}-soft-text`), colour(`${family}-soft`)),
    }))
  );
}

// ── Output ───────────────────────────────────────────────────────────────────

/** Regenerate tokens.css and the guide's contrast table under `root`. */
export function generateUiTokens({ root }) {
  const tokens = JSON.parse(readFileSync(join(root, UI_TOKENS_JSON), 'utf8'));
  writeFileSync(join(root, UI_TOKENS_CSS), renderTokensCss(tokens));
  const guide = join(root, UI_TOKENS_GUIDE);
  const table = `\n\n${renderContrastTable(tokens)}\n\n`;
  writeFileSync(
    guide,
    stampRegions(readFileSync(guide, 'utf8'), { 'ui-token-contrast': table }, UI_TOKENS_GUIDE)
  );
}

if (isEntryPoint(import.meta.url)) {
  parseCliArgsOrExit({}, { usage: 'Usage: node scripts/gen-ui-tokens.mjs' });
  const root = join(dirname(fileURLToPath(import.meta.url)), '..');
  generateUiTokens({ root });
  console.error(`[gen-ui-tokens] wrote ${UI_TOKEN_ARTIFACTS.join(' and ')} from ${UI_TOKENS_JSON}`);
}
