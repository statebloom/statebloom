import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { omitSiteBlocks } from './omit-blocks.mjs';

const REPO_ROOT = join(dirname(fileURLToPath(import.meta.url)), '..', '..', '..');

describe('omitSiteBlocks', () => {
  it('drops the marked blocks and nothing else', () => {
    const text = ['# T', '', '<!-- site:omit -->', '## App', 'secret', '<!-- /site:omit -->', '', '## Kept', 'text'].join('\n');
    expect(omitSiteBlocks(text)).toBe('# T\n\n## Kept\ntext');
  });

  it('throws on a block that is never closed, a stray close and a nested open', () => {
    expect(() => omitSiteBlocks('a\n<!-- site:omit -->\nb')).toThrow(/never closed/);
    expect(() => omitSiteBlocks('a\n<!-- /site:omit -->')).toThrow(/without an opening marker/);
    expect(() => omitSiteBlocks('<!-- site:omit -->\n<!-- site:omit -->')).toThrow(/inside the block/);
  });
});

describe('the public tokens page', () => {
  const page = omitSiteBlocks(
    readFileSync(join(REPO_ROOT, 'guides/design_system_tokens.md'), 'utf8'),
    'design_system_tokens.md'
  );

  it('leaves out the application-only and contributor-only sections', () => {
    for (const gone of [
      '`themes/*.ts`',
      'ThemeVariables',
      'design_system_custom_theme_recipe',
      'catppuccin_ramp_generator',
      'Component gallery',
      'gallery.html',
      'Migrating to a 12-step',
    ]) {
      expect(page, gone).not.toContain(gone);
    }
  });

  it('keeps the sections about what @statebloom/ui ships', () => {
    for (const kept of [
      '### The packaged theme (`@statebloom/ui`)',
      '## The token↔utility bridge',
      '### Spacing and density',
      '## Typography',
      '## Cascade layers in the island stylesheet',
      '## Layer (z-index) + elevation (shadow) scale',
      '## Forced-colors policy',
    ]) {
      expect(page, kept).toContain(kept);
    }
  });
});
