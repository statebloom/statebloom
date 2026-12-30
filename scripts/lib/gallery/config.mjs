// scripts/lib/gallery/config.mjs: what check:gallery (scripts/check-gallery.mjs) checks, and the values that several checks
// share. No browser and no side effect, so tests and scripts/conformance/features.mjs import it.

/** The run could not start: bad input or something that is not installed. */
export class SetupError extends Error {}
/** The checks besides axe, by the name scripts/gallery-check-exceptions.json uses. */
export const CHECKS = [
  'forced-colors-focus',
  'forced-colors-state',
  'forced-colors-shape',
  'reduced-motion',
  'target-size',
  'touch-target',
  'text-spacing',
  'text-size',
  'keyboard',
  'rtl',
];
/** The minimum target size, in CSS px (WCAG 2.2 SC 2.5.8). */
export const MIN_TARGET = 24;

export const THEMES = [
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
/** Themes whose `color-scheme` is `dark`. `system` runs under an emulated light OS preference. */
export const DARK_THEMES = new Set(['dark', 'dark-high-contrast', 'frappe', 'macchiato', 'mocha']);
export const PAGE_SECTION = '(page)';
/** A 1280 by 1024 screen zoomed to 400% (WCAG 1.4.10), in CSS px: narrow, and short for an overlay. */
export const REFLOW_VIEWPORT = { width: 320, height: 256 };
