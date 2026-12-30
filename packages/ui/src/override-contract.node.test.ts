// The primitive override contract. Each generic primitive accepts a `class` passthrough merged last
// through `tailwind-merge` (via `./cn.js`), so a conflicting consumer utility replaces the
// primitive's own default, with no `!important` and no reliance on generated-CSS source order.
// This file covers the class-string half: the merge result with the merge entry loaded, and a
// structural assertion that the primitives ship no `!important`. The cascade half is
// `override-cascade.browser.test.ts`: the island stylesheet's utilities sit in
// `@layer statebloom.components`, so an unlayered adopter rule beats them in either load order. The
// package ships no other layer order (an application's own order is its own choice), and the
// design-token guardrail is `pnpm run check:design-tokens`.
// `cn` merges Tailwind conflicts only once the merge entry is loaded (a host does so at boot).
import './merge.js';
import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { badgeClass } from './badge.js';
import { buttonClass } from './button.js';
import { cardClass } from './card.js';
import { cn } from './cn.js';
import { emptyStateClass } from './empty-state.js';
import { errorStateClass } from './error-state.js';
import { skeletonClass } from './skeleton.js';
import { spinnerClass } from './spinner.js';

const has = (cls: string, c: string): boolean => cls.split(/\s+/).includes(c);

const here = dirname(fileURLToPath(import.meta.url));
const readSrc = (name: string): string => readFileSync(resolve(here, name), 'utf8');

describe('override contract — a consumer utility deterministically beats a primitive default', () => {
  // The tone/size default and the consumer override are the same Tailwind property group, so
  // tailwind-merge keeps only the consumer's: the default is gone, not merely ordered before it.
  it('button: consumer padding wins the size default', () => {
    const cls = buttonClass({ size: 'md', class: 'px-8' });
    expect(cls).toContain('px-8');
    expect(cls).not.toContain('sb:px-4');
  });

  it('card: consumer elevation wins the base default', () => {
    const cls = cardClass({ class: 'shadow-none' });
    expect(cls).toContain('shadow-none');
    // — the real default (a custom `@theme` token), not a class card never emits.
    expect(has(cls, 'sb:shadow-raised')).toBe(false);
    expect(has(cardClass({}), 'sb:shadow-raised')).toBe(true);
  });

  it('skeleton: a smaller width/height override replaces the default', () => {
    const cls = skeletonClass({ class: 'h-6 w-1/2' });
    expect(has(cls, 'sb:w-full')).toBe(false);
    expect(has(cls, 'sb:h-4')).toBe(false);
    expect(has(cls, 'w-1/2')).toBe(true);
  });

  it('spinner: a size override drops the size default', () => {
    const cls = spinnerClass({ class: 'h-4 w-4' });
    expect(has(cls, 'sb:h-8')).toBe(false);
    expect(has(cls, 'sb:w-8')).toBe(false);
  });

  it('emptyState: p-4 replaces the default p-12', () => {
    const cls = emptyStateClass({ class: 'p-4' });
    expect(has(cls, 'sb:p-12')).toBe(false);
    expect(has(cls, 'p-4')).toBe(true);
  });

  it('errorState: p-2 replaces the page default p-8', () => {
    expect(has(errorStateClass({ layout: 'page', class: 'p-2' }), 'sb:p-8')).toBe(false);
  });

  it('custom theme tokens merge: text-2xs beats text-xs, duration-200 beats duration-fast', () => {
    expect(has(badgeClass({ class: 'text-2xs' }), 'sb:text-xs')).toBe(false);
    const btn = buttonClass({ class: 'duration-200 ease-in' });
    expect(has(btn, 'sb:duration-fast')).toBe(false);
    expect(has(btn, 'sb:ease-standard')).toBe(false);
  });

  it('every layer and elevation tier in tokens.json merges: z-auto beats z-<tier>, shadow-none beats shadow-<tier>', () => {
    // Read from tokens.json, so a tier added there without registering it in merge.ts fails here.
    // `z-auto` sits in the same tailwind-merge group as a numeric z-index (the design-token guard
    // rejects a numeric one in this tree).
    const tokens = JSON.parse(readFileSync(resolve(here, '../tokens.json'), 'utf8')) as Record<
      string,
      Record<string, unknown>
    >;
    const tiers = (group: string, prefix: string): string[] =>
      Object.keys(tokens[group] ?? {})
        .filter((key) => !key.startsWith('$'))
        .map((key) => key.slice(prefix.length));
    const zTiers = tiers('layer', 'z-index-');
    const shadowTiers = tiers('shadow', '');
    expect(zTiers).toContain('sticky');
    expect(shadowTiers).toContain('sticky');
    for (const tier of zTiers) expect(cn(`sb:z-${tier}`, 'z-auto'), tier).toBe('z-auto');
    for (const tier of shadowTiers) {
      expect(cn(`sb:shadow-${tier}`, 'shadow-none'), tier).toBe('shadow-none');
    }
  });

  it('button: the focus-ring width and colour are separate groups; a consumer width replaces ours', () => {
    // Unregistered, tailwind-merge reads `ring-focus` as a colour and drops it beside `ring-focus-ring`.
    const btn = buttonClass({});
    expect(has(btn, 'sb:focus-visible:ring-focus')).toBe(true);
    expect(has(btn, 'sb:focus-visible:ring-focus-ring')).toBe(true);
    const wide = buttonClass({ class: 'focus-visible:ring-4' });
    expect(has(wide, 'sb:focus-visible:ring-focus')).toBe(false);
    expect(has(wide, 'sb:focus-visible:ring-focus-ring')).toBe(true);
    expect(cn('stroke-icon', 'stroke-1')).toBe('stroke-1');
  });

  it('button and card: a consumer radius replaces the default radius', () => {
    const btn = buttonClass({ class: 'rounded-none' });
    expect(has(btn, 'rounded-none')).toBe(true);
    expect(has(btn, 'sb:rounded-control')).toBe(false);
    expect(has(buttonClass({}), 'sb:rounded-control')).toBe(true);
    const card = cardClass({ class: 'rounded-sm' });
    expect(has(card, 'rounded-sm')).toBe(true);
    expect(has(card, 'sb:rounded-surface')).toBe(false);
  });

  it('badge: consumer radius wins the base default', () => {
    const cls = badgeClass({ class: 'rounded-none' });
    expect(cls).toContain('rounded-none');
    expect(cls).not.toContain('sb:rounded-[var(--sb-radius-sm)]');
  });

  it('no primitive reaches for `!important` — the merge and the island layer do the work', () => {
    for (const file of ['button.ts', 'card.ts', 'badge.ts', 'input.ts']) {
      expect(readSrc(file)).not.toContain('!important');
    }
  });
});
