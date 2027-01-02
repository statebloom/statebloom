import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { blankComments } from '../../scripts/lib/blank-js-comments.mjs';
import { classRuns, componentCode } from '../../scripts/lib/component-classes.mjs';
import { hasRule, namedLayerUtilities } from '../../scripts/statebloom-guards/design-tokens.mjs';
import { badgeClass, type BadgeTone } from './src/badge.js';
import { buttonClass, type ButtonSize, type ButtonTone, type ButtonVariant } from './src/button.js';
import { cardClass, type CardSize, type CardTone } from './src/card.js';
import { emptyStateClass } from './src/empty-state.js';
import { errorStateClass } from './src/error-state.js';
import { selectTriggerClass, type SelectSize } from './src/select.js';
import { skeletonClass } from './src/skeleton.js';
import { spinnerClass } from './src/spinner.js';

const stylesPath = fileURLToPath(new URL('./styles.css', import.meta.url));

/** The stylesheet without its comments and its list of layers, whose names have dots too. */
const rules = (): string =>
  readFileSync(stylesPath, 'utf8').replaceAll(/\/\*[\s\S]*?\*\/|@layer [^{};]*(?=[{;])/g, '');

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
    expect(css).toMatch(/\.sb\\:bg-surface\)\s*\{[^}]*background-color/);
  });

  it('contains no unresolved @import (fully inlined, single self-contained file)', () => {
    const css = readFileSync(stylesPath, 'utf8');
    expect(css).not.toMatch(/@import/);
  });

  it('has a rule for every `sb:` class of the components, and for no other utility', async () => {
    const css = rules();
    const code = componentCode(fileURLToPath(new URL('../..', import.meta.url)));
    // Every class the sheet names, as it is written in the source.
    const named = new Set(
      [...css.matchAll(/\.((?:[\w-]|\\[^\n])+)/g)]
        .map(([, name]) => name!.replaceAll(/\\(.)/g, '$1'))
        .filter((name) => /^[a-z@[]/i.test(name))
    );
    const own = [...named].filter((name) => name.startsWith('sb:'));
    expect(own.length).toBeGreaterThan(500);
    expect(own.filter((name) => !code.includes(name))).toEqual([]);
    // `group/sb` marks an element that others select by, and has no rule of its own. The rest are the
    // layout classes, which are for the page.
    const layout = readFileSync(fileURLToPath(new URL('./layout.css', import.meta.url)), 'utf8');
    const others = [...named].filter((name) => !name.startsWith('sb:'));
    expect(others.filter((name) => name !== 'group/sb' && !layout.includes(`.${name}`))).toEqual(
      []
    );
    expect(others.every((name) => name === 'group/sb' || name.startsWith('sb-'))).toBe(true);

    const classes = classRuns(code)
      .split('\n')
      .map((run) => /^[^'"`]+/.exec(run)![0].replace(/[,;)}>]*$/, ''))
      // `sb:` alone is the prefix itself, and a class with a quote in it (`content-['']`) is cut short.
      .filter((name) => name !== 'sb:' && !name.endsWith('['));
    expect(classes.filter((name) => !hasRule(css, name))).toEqual([]);
  });

  it('selects nothing by a bare element or by `*` outside the components', () => {
    const css = rules();
    const wide = [...css.matchAll(/(?<=[{};]\s*)([^{};@]+)\{([^{}]*)/g)]
      .map(([, selector, body]) => ({
        body: body!,
        selector: selector!.replaceAll(/\s+/g, ' ').trim(),
      }))
      .filter(
        ({ selector }) =>
          selector !== '' &&
          // A nested rule selects under its parent, which this list judges.
          !selector.startsWith('&') &&
          !/^(?:to|from|[\d.]+%)$/.test(selector) &&
          !/sb|:root|:host|\[data-theme|\[data-density/.test(selector)
      );
    // Tailwind's fallback for an engine without `@property`: it sets its own variables and paints nothing.
    expect(wide.map(({ selector }) => selector)).toEqual(['*, ::before, ::after, ::backdrop']);
    for (const line of wide[0]!.body.split(';')) expect(line.trim()).toMatch(/^(?:--tw-|$)/);
    expect(css).toMatch(/\[class\*='sb:'\][^{]*\{\s*box-sizing: border-box/);
  });

  it('gives its keyframes names of their own', () => {
    const names = [...readFileSync(stylesPath, 'utf8').matchAll(/@keyframes ([\w-]+)/g)];
    expect(names.length).toBeGreaterThan(0);
    expect(names.map(([, name]) => name).filter((name) => !name!.startsWith('sb-'))).toEqual([]);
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

  it('defines .duration-fast and .ease-standard', () => {
    const css = readFileSync(stylesPath, 'utf8');
    expect(css).toMatch(/\.sb\\:duration-fast\)\s*\{[^}]*transition-duration/);
    expect(css).toMatch(/\.sb\\:ease-standard\)\s*\{[^}]*--tw-ease/);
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
    expect(css).toMatch(/\.sb\\:rounded-control\)\s*\{\s*border-radius:\s*var\(--sb-radius-md\)/);
    expect(css).toMatch(/\.sb\\:rounded-surface\)\s*\{\s*border-radius:\s*var\(--sb-radius-lg\)/);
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
    const tones = ['neutral', 'info', 'success', 'warning', 'danger'] as const;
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
