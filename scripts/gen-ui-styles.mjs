#!/usr/bin/env node
// scripts/gen-ui-styles.mjs
//
// Generates packages/ui/styles.css. Running `tailwindcss -i styles.entry.css -o styles.css` on its
// own does not reproduce the checked-in file: it leaves out the generated-file banner
// (@tailwindcss/cli knows nothing about this repo's convention; compare tokens.css's matching
// banner) and it does not run the repo's formatter, while
// the checked-in file is formatted (husky's pre-commit `lint-staged` runs oxfmt on every staged
// file). A file regenerated that way would drop the banner and disagree with the drift gate's own
// (oxfmt-formatted) comparison target.
//
// The entry names no content source either: this script hands Tailwind the `sb:` classes the components
// use (scripts/lib/component-classes.mjs), so that no other word of their source becomes a rule.
//
// This wrapper does the complete job in one command: generate (capturing @tailwindcss/cli's
// stdout rather than letting it write styles.css directly; see below), apply the shared
// `applyLayeredThemeCascade` and `ownKeyframes` transforms, prepend the banner (skipped if already present, so running
// it twice never double-prepends), then format. Run via `pnpm --filter @statebloom/ui run
// gen:styles`, which sets cwd to packages/ui, where `styles.css` is written.
//
// `--stdout` (invoked by `gen:styles:stdout`, which `pnpm run check:ui-styles-drift` uses as the
// pre-formatting half of its comparison) shares the same generate-then-transform code path and
// differs only in the last step: it prints the transformed CSS to stdout instead of writing the
// file, and skips the banner and oxfmt (the drift gate applies its own oxfmt afterward, and strips
// the checked-in file's banner before comparing; see `pnpm run check:ui-styles-drift`'s header comment).
// Both paths must go through this one script: post-processing added only to the file-writing path
// would regenerate styles.css correctly while the drift gate compared against untransformed output
// and failed on a correctly generated file.
import { spawnSync } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseCliArgsOrExit } from './lib/cli-args.mjs';
import { classRuns, componentCode } from './lib/component-classes.mjs';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');

const BANNER = `/*
 * @statebloom/ui — no-build island stylesheet. GENERATED FILE — DO NOT EDIT.
 *
 * Canonical source: packages/ui/styles.entry.css (+ packages/ui/src, packages/view/src).
 * Regenerate:       pnpm --filter @statebloom/ui run gen:styles
 * Rationale, scope and usage: packages/ui/README.md § No-build / island styling
 *
 * Hand edits here are caught by \`ui-styles-drift-check\`.
 */

`;

// applyLayeredThemeCascade(css): the theme-cascade transform, shared by both generation paths.
//
// styles.entry.css imports both custom-property sources (tailwindcss/theme.css, ./tokens.css)
// with a native `layer(theme)` import qualifier (see that file's header comment for the cascade
// mechanics and the measured matrix behind them), so @tailwindcss/cli already emits both blocks
// inside `@layer theme { ... }`. An import qualifier cannot zero their specificity: `:where()` has
// no `@import` equivalent, so for tailwindcss/theme.css's `:root, :host` it is applied here as a
// text transform on the compiled output. tokens.css needs no transform because it ships its theme
// selectors as `:where(...)` itself, so its entry below is an identity that still has to match
// exactly once: a tokens.css with a bare `:root {` fails here instead of shipping 0-1-0.
//
// Anchored on @tailwindcss/cli's deterministic raw (pre-oxfmt) output shape for these two blocks.
// It must run on the raw output (before either generation path's formatting step) so the same
// anchor string works for both: `gen:styles` formats afterward, `gen:styles:stdout` never formats.
//
// Throws, rather than returning the input unchanged, if an anchor is missing. A transform that
// no-ops on a format change would ship unlayered, full-specificity theme blocks with a green
// `gen:styles` run and a green drift gate (the drift gate only proves the checked-in file matches
// whatever this script produces, not that this script still does anything).
const COMPACT_BLOCK = ":where([data-density='compact']) {\n    --spacing: 0.2rem;\n  }\n";
function applyLayeredThemeCascade(css) {
  return [
    {
      label: "the tailwindcss/theme.css block (':root, :host')",
      anchor: '@layer theme {\n  :root, :host {',
      zeroed: '@layer theme {\n  :where(:root), :where(:host) {',
    },
    {
      label: "the tokens.css light-theme block (already ':where()')",
      anchor: "@layer theme {\n  :where(:root, [data-theme='light'], [data-theme='system']) {",
      zeroed: "@layer theme {\n  :where(:root, [data-theme='light'], [data-theme='system']) {",
    },
    {
      // A page with its own Tailwind sets `--spacing` on `:root` in `@layer theme`, which would beat
      // `<html data-density>` there. The attribute is the page's own choice, so it wins from the next
      // layer, and an unlayered `--spacing` of the page still beats it.
      label: "the tokens.css density block (:where([data-density='compact']))",
      anchor: `  ${COMPACT_BLOCK}`,
      zeroed: `}\n@layer statebloom.base {\n  ${COMPACT_BLOCK}}\n@layer theme {\n`,
    },
  ].reduce((text, { label, anchor, zeroed }) => {
    const occurrences = text.split(anchor).length - 1;
    if (occurrences !== 1) {
      throw new Error(
        `applyLayeredThemeCascade: expected exactly one occurrence of ${label}'s anchor ` +
          `(${JSON.stringify(anchor)}) in @tailwindcss/cli's output, found ${occurrences}. Has ` +
          '@tailwindcss/cli changed its output format, or did styles.entry.css stop importing ' +
          "that source with 'layer(theme)'? Update this anchor (and re-verify against the real " +
          'CLI output) rather than relaxing this check.'
      );
    }
    return text.replace(anchor, zeroed);
  }, css);
}

/**
 * Give the keyframes names of our own. Keyframes have one namespace per page and Tailwind writes them
 * outside every layer, so its `spin` and `pulse` would replace a host page's (#1028). Throws when a name
 * is new, so that it gets one too.
 */
function ownKeyframes(css) {
  const names = [...css.matchAll(/@keyframes ([\w-]+)/g)].map(([, name]) => name);
  return names.reduce((text, name) => {
    const use = new RegExp(`(--animate-${name}:\\s*)${name}(?=\\s)`, 'g');
    if ((text.match(use) ?? []).length !== 1) {
      throw new Error(`ownKeyframes: expected one \`--animate-${name}: ${name} …\` in the output.`);
    }
    return text
      .replaceAll(use, `$1sb-${name}`)
      .replace(`@keyframes ${name}`, `@keyframes sb-${name}`);
  }, css);
}

/** Run a command with inherited stdio (progress/errors visible); throw on non-zero exit. */
function runInherit(cmd, args) {
  const result = spawnSync(cmd, args, { stdio: 'inherit' });
  if (result.error) throw result.error;
  if (result.status !== 0) {
    throw new Error(`${cmd} ${args.join(' ')} exited with code ${result.status}`);
  }
}

/** Run a command, capturing stdout as a string (stderr still inherited); throw on non-zero exit. */
function runCaptureStdout(cmd, args) {
  const result = spawnSync(cmd, args, { stdio: ['inherit', 'pipe', 'inherit'] });
  if (result.error) throw result.error;
  if (result.status !== 0) {
    throw new Error(`${cmd} ${args.join(' ')} exited with code ${result.status}`);
  }
  return result.stdout.toString('utf8');
}

const { values: flags } = parseCliArgsOrExit(
  { stdout: { type: 'boolean' } },
  { usage: 'Usage: node scripts/gen-ui-styles.mjs [--stdout]' }
);
const stdoutMode = flags.stdout === true;

/** Tailwind's output for the entry and the classes of the components. */
function compile() {
  const dir = mkdtempSync(join(tmpdir(), 'statebloom-ui-styles-'));
  try {
    writeFileSync(join(dir, 'classes.txt'), classRuns(componentCode(ROOT)));
    writeFileSync(
      join(dir, 'entry.css'),
      `@import ${JSON.stringify(join(ROOT, 'packages/ui/styles.entry.css'))};\n@source './classes.txt';\n`
    );
    return runCaptureStdout('tailwindcss', ['-i', join(dir, 'entry.css'), '-o', '-']);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

const layeredCss = ownKeyframes(applyLayeredThemeCascade(compile()));

if (stdoutMode) {
  process.stdout.write(layeredCss);
} else {
  const withBanner = layeredCss.startsWith(BANNER) ? layeredCss : BANNER + layeredCss;
  writeFileSync('styles.css', withBanner);
  runInherit('pnpm', ['exec', 'oxfmt', '--write', 'styles.css']);
  console.error('[gen-ui-styles] wrote styles.css (generated, banner present, oxfmt-formatted)');
}
