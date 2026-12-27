import { spawnSync } from 'node:child_process';
import { mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { blankComments } from '../../scripts/lib/blank-js-comments.mjs';
import { hasRule, namedLayerUtilities } from '../../scripts/statebloom-guards/design-tokens.mjs';
import { badgeClass, type BadgeTone } from './src/badge.js';
import { buttonClass, type ButtonSize, type ButtonTone, type ButtonVariant } from './src/button.js';
import { cardClass, type CardSize, type CardTone } from './src/card.js';
import { emptyStateClass } from './src/emptyState.js';
import { errorStateClass } from './src/errorState.js';
import { selectTriggerClass, type SelectSize } from './src/select.js';
import { skeletonClass } from './src/skeleton.js';
import { spinnerClass } from './src/spinner.js';

const stylesPath = fileURLToPath(new URL('./styles.css', import.meta.url));

describe('styles.css (no-build island stylesheet)', () => {
  it('does NOT ship Tailwind preflight (the global CSS reset)', () => {
    // preflight.css's own first real rule, verbatim. If this string appears, the stylesheet was
    // built from the full `@import 'tailwindcss'` entry instead of the reset-free one
    // (tailwindcss/theme.css + tailwindcss/utilities.css), which would zero out the host page's
    // own styling.
    const css = readFileSync(stylesPath, 'utf8');
    expect(css).not.toContain('*, ::after, ::before, ::backdrop');
  });

  it("contains a real, resolved rule for sb-input's base surface color", () => {
    // inputBase (packages/ui/src/input.ts) unconditionally carries `bg-surface`, which resolves
    // against tokens.css's `--color-surface`. A resolved rule here proves the @source scan
    // reached input.ts and tokens.css supplied the color.
    const css = readFileSync(stylesPath, 'utf8');
    expect(css).toMatch(/\.bg-surface\s*\{[^}]*background-color/);
  });

  it('contains no unresolved @import (fully inlined, single self-contained file)', () => {
    const css = readFileSync(stylesPath, 'utf8');
    expect(css).not.toMatch(/@import/);
  });

  it('sets box-sizing: border-box globally', () => {
    // Without preflight, the browser's own UA default for a real <input> is content-box in
    // Chrome/WebKit, so inputBase's `w-full border ... px-3 py-2` (packages/ui/src/input.ts)
    // computes its padding/border on top of the full-width calculation, visibly overflowing the
    // element's container. styles.entry.css adds this one preflight rule back, and only this one;
    // see that file's comment for why it is safe alongside "reset-free by design".
    const css = readFileSync(stylesPath, 'utf8');
    expect(css).toMatch(/\*,\s*::before,\s*::after\s*\{[^}]*box-sizing:\s*border-box/);
  });

  it('builds only from the component sources, never from prose in the directory it is run from', () => {
    // Tailwind's automatic source detection scans the directory the CLI runs in. The entry turns it
    // off (`source(none)` on the utilities import), so a class written only in a README there must
    // not become a rule, while the classes the components emit still do. The scratch directory
    // stands in for the package root; the real entry is imported from it by absolute path.
    const dir = mkdtempSync(join(tmpdir(), 'statebloom-ui-source-scan-'));
    try {
      writeFileSync(
        join(dir, 'README.md'),
        'A class named only here: `px-77` and `bg-accent-soft-border`.\n'
      );
      writeFileSync(
        join(dir, 'planted.test.ts'),
        "export const planted = 'z-dev duration-slow';\n"
      );
      const entry = fileURLToPath(new URL('./styles.entry.css', import.meta.url));
      writeFileSync(join(dir, 'entry.css'), `@import ${JSON.stringify(entry)};\n`);
      const tailwindcss = fileURLToPath(
        new URL('./node_modules/.bin/tailwindcss', import.meta.url)
      );
      const built = spawnSync(tailwindcss, ['-i', 'entry.css', '-o', '-'], {
        cwd: dir,
        encoding: 'utf8',
        maxBuffer: 64 * 1024 * 1024,
      });
      expect(built.status, built.stderr).toBe(0);
      expect(built.stdout).not.toMatch(/\.px-77\b/);
      expect(built.stdout).not.toMatch(/\.bg-accent-soft-border\b/);
      expect(built.stdout).not.toMatch(/\.z-dev\b/);
      expect(built.stdout).not.toMatch(/\.duration-slow\b/);
      // Component classes (packages/ui/src and packages/view/src) still reach the output.
      expect(built.stdout).toMatch(/\.px-3\s*\{/);
      expect(built.stdout).toMatch(/\.ps-5\s*\{/);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  }, 60_000);

  it('does not contain classes that only the README and DESIGN.md mention', () => {
    // `px-10`, `bg-accent-soft-border`, `duration-slow` and `z-dev` appear in packages/ui prose as
    // examples of classes the closed island stylesheet does not carry.
    const css = readFileSync(stylesPath, 'utf8');
    for (const name of ['px-10', 'bg-accent-soft-border', 'duration-slow', 'z-dev']) {
      expect(css).not.toMatch(new RegExp(`\\.${name}\\s*\\{`));
    }
  });

  it('carries the generated-file banner (scripts/gen-ui-styles.mjs prepends it)', () => {
    // `tailwindcss -i styles.entry.css -o styles.css` alone produces no banner; only
    // scripts/gen-ui-styles.mjs (invoked via `pnpm run gen:styles`) adds one. This suite is what
    // fails a bannerless regeneration: `pnpm run check:ui-styles-drift` strips the leading comment block
    // before comparing, so it cannot see a missing banner.
    const css = readFileSync(stylesPath, 'utf8');
    expect(css).toMatch(
      /^\/\*\n \* @statebloom\/ui — no-build island stylesheet\. GENERATED FILE — DO NOT EDIT\./
    );
  });

  it('defines.text-2xs,.duration-fast and.ease-standard', () => {
    const css = readFileSync(stylesPath, 'utf8');
    expect(css).toMatch(/\.text-2xs\s*\{[^}]*font-size/);
    expect(css).toMatch(/\.duration-fast\s*\{[^}]*transition-duration/);
    expect(css).toMatch(/\.ease-standard\s*\{[^}]*--tw-ease/);
  });

  it("leaves Tailwind's own --radius-md and --radius-lg at Tailwind's values", () => {
    // The package's radii are --sb-radius-*. Redeclaring Tailwind's md/lg radius keys would resize
    // every md/lg rounded utility in an adopter's app that loads this stylesheet or tokens.css.
    // The class names are only described in words: Tailwind's source detection reads this file.
    const declared = (css: string, name: string): string[] =>
      [...css.matchAll(new RegExp(`(?<![\\w-])${name}:\\s*([^;]+);`, 'g'))].map(([, v]) => v ?? '');
    const css = readFileSync(stylesPath, 'utf8');
    const tokens = readFileSync(fileURLToPath(new URL('./tokens.css', import.meta.url)), 'utf8');
    for (const [name, tailwindValue] of [
      ['--radius-md', '0.375rem'],
      ['--radius-lg', '0.5rem'],
    ] as const) {
      expect(declared(tokens, name), `tokens.css ${name}`).toEqual([]);
      for (const value of declared(css, name)) {
        expect(value, `styles.css ${name}`).toBe(tailwindValue);
      }
    }
    // The components' radii come from the bridged utilities instead.
    expect(css).toMatch(/\.rounded-control\s*\{\s*border-radius:\s*var\(--sb-radius-md\)/);
    expect(css).toMatch(/\.rounded-surface\s*\{\s*border-radius:\s*var\(--sb-radius-lg\)/);
  });

  it('has a rule for every named z-* and shadow-* utility in packages/ui/src and packages/view/src', () => {
    // styles.css is Tailwind's compile of exactly these sources (styles.entry.css @source), so a
    // `z-<name>` or `shadow-<name>` written in a component with no matching --z-index-<name> or
    // --shadow-<name> theme key leaves no rule here. Test files are not @source'd.
    const css = readFileSync(stylesPath, 'utf8');
    const missing: string[] = [];
    let found = 0;
    for (const dir of ['./src', '../view/src']) {
      const root = fileURLToPath(new URL(dir, import.meta.url));
      for (const rel of readdirSync(root, { recursive: true, encoding: 'utf8' })) {
        if (!rel.endsWith('.ts') || rel.endsWith('.test.ts')) continue;
        const code = blankComments(readFileSync(join(root, rel), 'utf8'));
        for (const { utility, line } of namedLayerUtilities(code)) {
          found += 1;
          if (!hasRule(css, utility)) missing.push(`${dir}/${rel}:${line} ${utility}`);
        }
      }
    }
    expect(found, 'the scan found the primitives’ z-overlay/shadow-raised uses').toBeGreaterThan(0);
    expect(missing).toEqual([]);
  });

  it('has a rule for every class a slice factory can emit', () => {
    const css = readFileSync(stylesPath, 'utf8');
    const tones = ['neutral', 'info', 'success', 'warning', 'destructive'] as const;
    const sizes = ['sm', 'md', 'lg'] as const;
    const emitted = new Set<string>();
    const add = (cls: string): void =>
      cls
        .split(/\s+/)
        .filter(Boolean)
        .forEach((c) => emitted.add(c));
    for (const tone of tones satisfies readonly BadgeTone[]) add(badgeClass({ tone }));
    for (const variant of [
      'primary',
      'outline',
      'ghost',
      'subtle',
    ] as const satisfies readonly ButtonVariant[]) {
      for (const size of sizes satisfies readonly ButtonSize[]) {
        for (const tone of tones satisfies readonly ButtonTone[])
          add(buttonClass({ variant, size, tone }));
      }
    }
    for (const tone of tones satisfies readonly CardTone[]) {
      for (const size of sizes satisfies readonly CardSize[]) add(cardClass({ tone, size }));
    }
    for (const shape of ['text', 'block', 'circle'] as const) add(skeletonClass({ shape }));
    for (const size of sizes) add(spinnerClass({ size }));
    for (const size of ['lg', 'sm'] as const) add(emptyStateClass({ title: 'x', size }));
    for (const layout of ['banner', 'page'] as const) add(errorStateClass({ layout }));
    for (const size of sizes satisfies readonly SelectSize[]) add(selectTriggerClass({ size }));

    // Tailwind escapes every character outside [A-Za-z0-9_-] with a backslash in a class selector.
    const selector = (c: string): string =>
      `.${c.replaceAll(/[^A-Za-z0-9_-]/g, (ch) => `\\${ch}`)}`;
    // Classes that are variant hooks / markers rather than generated utilities.
    const markers = new Set(['group', 'peer', 'container']);
    const missing = [...emitted].filter((c) => !markers.has(c) && !css.includes(selector(c)));
    expect(missing).toEqual([]);
  });
});
