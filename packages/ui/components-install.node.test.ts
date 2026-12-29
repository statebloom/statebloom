// @vitest-environment happy-dom
// What the docs tell an application to copy: the Tailwind entry of this README, which the
// Components page prints, and that page's script. The entry is built in a scratch project that
// has the built packages in its node_modules, and the script is run.
import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { tailwindEntry } from '../../site/scripts/lib/tailwind-entry.mjs';
import { hasRule } from '../../scripts/statebloom-guards/design-tokens.mjs';

const path = (rel: string): string => fileURLToPath(new URL(rel, import.meta.url));
const read = (rel: string): string => readFileSync(path(rel), 'utf8');

const readme = read('./README.md');

describe('the Tailwind entry', () => {
  let project: string;

  beforeAll(() => {
    project = mkdtempSync(join(tmpdir(), 'statebloom-ui-install-'));
    for (const [target, link] of [
      ['.', 'node_modules/@statebloom/ui'],
      ['../view', 'node_modules/@statebloom/view'],
      ['../../node_modules/tailwindcss', 'node_modules/tailwindcss'],
    ]) {
      mkdirSync(dirname(join(project, link)), { recursive: true });
      symlinkSync(path(target), join(project, link), 'junction');
    }
    mkdirSync(join(project, 'src'));
  });

  afterAll(() => {
    rmSync(project, { recursive: true, force: true });
  });

  it('builds rules for component classes and state-* classes', () => {
    writeFileSync(join(project, 'src/app.css'), tailwindEntry(readme));
    const built = spawnSync(
      path('./node_modules/.bin/tailwindcss'),
      ['-i', 'src/app.css', '-o', '-'],
      { cwd: project, encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 }
    );
    expect(built.status, built.stderr).toBe(0);
    expect(hasRule(built.stdout, 'sb:bg-success-strong')).toBe(true);
    // `callout()`: its classes are only in its own module.
    expect(hasRule(built.stdout, 'sb:[overflow-wrap:anywhere]')).toBe(true);
    expect(hasRule(built.stdout, 'sb:state-checked:bg-accent-soft')).toBe(true);
  });

  it('is complete wherever the README prints one', () => {
    const entries = [...readme.matchAll(/^```css\n([\s\S]*?)\n```$/gm)]
      .map((match) => match[1])
      .filter((css) => css.includes("@import 'tailwindcss'"));
    expect(entries.length).toBeGreaterThan(1);
    for (const css of entries) {
      expect(css).toContain("@import '@statebloom/ui/variants.css';");
      expect(css).toContain("@source '../node_modules/@statebloom/ui/dist';");
      expect(css).toContain("@source '../node_modules/@statebloom/view/dist';");
    }
  });

  it.each([
    ['the block', /^```css$/gm, '```text'],
    ['variants.css', /^@import '@statebloom\/ui\/variants\.css'.*$/gm, ''],
    ['the ui @source line', /^@source '\.\.\/node_modules\/@statebloom\/ui\/dist';$/gm, ''],
    ['the view @source line', /^@source '\.\.\/node_modules\/@statebloom\/view\/dist';$/gm, ''],
  ])('is refused without %s', (_, pattern, replacement) => {
    expect(() => tailwindEntry(readme.replaceAll(pattern, replacement))).toThrow(/Quick start/);
  });
});

describe('the Components page script', () => {
  it('renders a named button whose class replaces the default padding', async () => {
    const script = read('../../site/src/pages/components.astro').match(
      /<CodeBlock lang="ts" code=\{`([\s\S]*?)`\}/
    )?.[1];
    expect(script).toBeDefined();
    // The page's imports, resolved from this package as an application would resolve them.
    const modules: Record<string, () => Promise<object>> = {
      '@statebloom/ui': () => import('@statebloom/ui'),
      '@statebloom/ui/date-picker': () => import('@statebloom/ui/date-picker'),
      '@statebloom/ui/merge': () => import('@statebloom/ui/merge'),
      '@statebloom/view': () => import('@statebloom/view'),
    };
    const imports = /^import (?:\{([^}]*)\} from )?'([^']+)';.*$/gm;
    const scope = new Map<string, unknown>();
    for (const [, names, specifier] of script!.matchAll(imports)) {
      const module = (await modules[specifier]!()) as Record<string, unknown>;
      for (const name of names?.split(',') ?? []) scope.set(name.trim(), module[name.trim()]);
    }
    new Function(...scope.keys(), script!.replaceAll(imports, ''))(...scope.values());

    const button = document.querySelector('button')!;
    expect(button.textContent?.trim()).toBe('Save');
    expect(button.classList).toContain('px-6');
    expect(button.classList).not.toContain('sb:px-4');
    expect(customElements.get('sb-date-picker')).toBeDefined();
  });
});
