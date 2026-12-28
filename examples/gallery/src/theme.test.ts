// public/theme.js, run as the browser runs a classic script: it reads `?theme=` and sets
// <html data-theme>, falling back to `system`.
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import { describe, expect, it } from 'vitest';

const SCRIPT = readFileSync(new URL('../public/theme.js', import.meta.url), 'utf8');
const THEME_IDS = [
  'system',
  'light',
  'dark',
  'high-contrast',
  'dark-high-contrast',
  'latte',
  'frappe',
  'macchiato',
  'mocha',
];

function run(search: string): { dataset: Record<string, string>; dir: string } {
  const dataset: Record<string, string> = {};
  const documentElement = { dataset, dir: '' };
  runInNewContext(SCRIPT, { URLSearchParams, location: { search }, document: { documentElement } });
  return { dataset, dir: documentElement.dir };
}

function themeFor(search: string): string | undefined {
  return run(search).dataset.theme;
}

describe('theme.js', () => {
  it.each(THEME_IDS)('applies ?theme=%s', (id) => {
    expect(themeFor(`?theme=${id}`)).toBe(id);
  });

  it.each(['', '?theme=', '?theme=solarized', '?theme=Mocha', '?theme=default', '?theme=toString'])(
    'falls back to system for %j',
    (search) => {
      expect(themeFor(search)).toBe('system');
    }
  );
});

describe('theme.js, right-to-left switch', () => {
  it('sets dir=rtl on <html> for ?dir=rtl, beside the theme', () => {
    const { dataset, dir } = run('?theme=dark&dir=rtl');
    expect(dir).toBe('rtl');
    expect(dataset.theme).toBe('dark');
  });

  it.each(['', '?theme=dark', '?dir=', '?dir=ltr', '?dir=RTL', '?dir=auto'])(
    'leaves the direction alone for %j',
    (search) => {
      expect(run(search).dir).toBe('');
    }
  );
});

describe('theme.js, density switch', () => {
  it('sets data-density for ?density=compact, beside the theme', () => {
    const { dataset } = run('?theme=dark&density=compact');
    expect(dataset.density).toBe('compact');
    expect(dataset.theme).toBe('dark');
  });

  it.each(['', '?density=', '?density=cozy'])('leaves the density alone for %j', (search) => {
    expect(run(search).dataset.density).toBeUndefined();
  });
});

describe('theme.js, single-section view', () => {
  it('marks <html> for ?section=<id>, beside the theme', () => {
    const { dataset } = run('?theme=dark&section=tabs');
    expect(dataset.view).toBe('section');
    expect(dataset.theme).toBe('dark');
  });

  it.each(['', '?section=', '?theme=dark'])('leaves the full page for %j', (search) => {
    expect(run(search).dataset.view).toBeUndefined();
  });
});
