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
//   - the light block on `:where(:root, [data-theme='light'], [data-theme='system'])`: every colour
//     token with `rootVar !== false` and no `theme: true`, aliases resolved to literals, except a
//     token marked `follow: true`, which is `var(--<target>)` in every block so it moves when the
//     target is overridden (`--sb-focus-ring: var(--sb-accent-strong)`);
//   - the same tokens of every other type on `:where(:root)`: no theme changes them, so a nested
//     `data-theme` must not set them back over an override. A token with a value per media condition
//     (`$extensions["app.statebloom.media"]`) comes again in a media block;
//   - the density blocks. A token of the group with `density: true` is what `--spacing` is under
//     `data-density="<token>"`. A token with `spacing: <steps>` is that many steps of `--spacing`,
//     written again on `[data-density]`: a `var()` is resolved where it is declared;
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
// table always reports the shipped values. A pair below its minimum fails the run.
//
// packages/ui/theme/ has what this script shares with `statebloom-theme`, the published command that
// writes a brand's theme: the token names and selectors, the colour arithmetic and the pairs.
//
// Dependency-free on purpose: the token format is DTCG 2025.10 and this script reads only the
// subset tokens.json uses (oklch and srgb colours, dimension, duration, number, cubicBezier,
// fontFamily, shadow, `{group.token}` aliases). Anything else fails here rather than emitting a wrong value.
import { readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { contrastRatio } from '../packages/ui/theme/colour.mjs';
import { shortfalls, SURFACES } from '../packages/ui/theme/pairs.mjs';
import {
  aliasTarget,
  block,
  colourLookup,
  cssColor,
  cssValue,
  flattenTokens,
  lightBlock,
  mediaBlock,
  num,
  printBlock,
  rawValue,
  SPACING_STEP,
  STATIC_SELECTOR,
  themeBlocks,
  THEME_NAMES,
} from '../packages/ui/theme/tokens.mjs';
import { parseCliArgsOrExit } from './lib/cli-args.mjs';
import { isEntryPoint } from './lib/entry-point.mjs';
import { stampRegions } from './lib/statebloom-generated.mjs';

/** Repository-relative paths this generator reads and writes. */
export const UI_TOKENS_JSON = 'packages/ui/tokens.json';
export const UI_TOKENS_CSS = 'packages/ui/tokens.css';
export const UI_TOKENS_GUIDE = 'guides/design_system_tokens.md';
/** The committed files this generator writes. */
export const UI_TOKEN_ARTIFACTS = [UI_TOKENS_CSS, UI_TOKENS_GUIDE];

const MEDIA_EXTENSION = 'app.statebloom.media';

const DENSITY_SELECTOR = ':where(:root, [data-density])';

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
 * Density: set data-density="compact" on <html> or on any element. It sets --spacing there, so
 * Tailwind utilities of your own inside it tighten too. --spacing is not set anywhere else.
 * Print always uses the light tokens, whatever data-theme or the OS says.
 */
`;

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
  const value = (entry, theme) => {
    if (entry.follow) return `var(--${followTarget(entry, byPath).name})`;
    if (entry.spacing !== undefined) {
      return `calc(var(--spacing, ${SPACING_STEP}rem) * ${num(entry.spacing)})`;
    }
    return cssValue(entry.type, rawValue(entry, theme, byPath), entry.path);
  };

  const rootVars = entries.filter(({ flags }) => flags.rootVar && !flags.theme);
  const themed = rootVars.filter(({ type }) => type === 'color');

  const describedLines = (list) =>
    list.flatMap((entry) => [
      ...[entry.groupDescription, entry.token.$description]
        .filter((text) => text !== undefined)
        .map((text) => `/* ${text} */`),
      `--${entry.name}: ${value(entry, 'light')};`,
    ]);
  const light = ['color-scheme: light;', ...describedLines(themed)];
  const themeless = rootVars.filter(({ type }) => type !== 'color');
  const fixed = themeless.filter(({ spacing }) => spacing === undefined);
  const spaced = themeless.filter(({ spacing }) => spacing !== undefined);

  const conditions = new Map();
  for (const entry of entries) {
    const perMedia = Object.entries(entry.token.$extensions?.[MEDIA_EXTENSION] ?? {});
    if (perMedia.length > 0 && !fixed.includes(entry)) {
      throw new Error(`${entry.path}: only a :root token that no theme changes varies by media`);
    }
    for (const [query, raw] of perMedia) {
      const lines = conditions.get(query) ?? [];
      conditions.set(query, [
        ...lines,
        `--${entry.name}: ${cssValue(entry.type, raw, entry.path)};`,
      ]);
    }
  }
  const density = entries.filter(({ flags }) => flags.density);

  const themeLines = ({ name, colorScheme }) => [
    `color-scheme: ${colorScheme};`,
    ...themed.map((entry) => `--${entry.name}: ${value(entry, name)};`),
  ];
  const print = themeLines({ name: 'light', colorScheme: 'light' });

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

  const blocks = [
    lightBlock(light),
    ...(fixed.length > 0 ? [block(STATIC_SELECTOR, describedLines(fixed))] : []),
    ...[...conditions].map(([query, lines]) => mediaBlock(query, STATIC_SELECTOR, lines)),
    ...density.map((entry) =>
      block(`:where([data-density='${entry.key}'])`, [`--spacing: ${value(entry, 'light')};`])
    ),
    ...(spaced.length > 0 ? [block(DENSITY_SELECTOR, describedLines(spaced))] : []),
    ...themeBlocks(themeLines),
    block('@theme inline', bridge),
    block('@theme', theme),
    printBlock(print),
  ];
  return `${BANNER}\n${blocks.join('\n\n')}\n`;
}

// ── Contrast ─────────────────────────────────────────────────────────────────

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
/** @type {[string, (family: string) => string[]][]} */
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

/**
 * `[theme, colour(name)]` for every theme.
 *
 * @returns {[string, ReturnType<typeof colourLookup>][]}
 */
const eachTheme = (tokens) => THEME_NAMES.map((theme) => [theme, colourLookup(tokens, theme)]);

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
    ...SURFACES.map((surface) => ratio(colour('focus-ring'), colour(surface))),
  ]);
  return [
    markdownTable(['Theme', 'Tone', ...CONTRAST_COLUMNS.map(([heading]) => heading)], rows),
    'The focus ring (`--sb-focus-ring`) against the surfaces it is drawn on. It needs 3:1 (SC 1.4.11).',
    markdownTable(
      ['Theme', ...SURFACES.map((surface) => `Focus ring on \`${surface}\``)],
      ringRows
    ),
  ].join('\n\n');
}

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

/** Throws when a pair the components use misses its contrast, naming the theme and the pair. */
export function assertContrast(tokens) {
  const missed = eachTheme(tokens).flatMap(([theme, colour]) =>
    shortfalls(colour).map(
      (pair) =>
        `${theme}: --sb-${pair.fg} on --sb-${pair.bg} is ${pair.ratio.toFixed(2)}:1, needs ${pair.min}:1`
    )
  );
  if (missed.length > 0) throw new Error(`${UI_TOKENS_JSON}:\n${missed.join('\n')}`);
}

/** Regenerate tokens.css and the guide's contrast table under `root`. */
export function generateUiTokens({ root }) {
  const tokens = JSON.parse(readFileSync(join(root, UI_TOKENS_JSON), 'utf8'));
  assertContrast(tokens);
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
