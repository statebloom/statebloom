import { registerIcons, svg } from '@statebloom/view';

/**
 * The gallery's icon catalog: a few simple glyphs on the 24 by 24 grid that `icon()` draws with
 * `currentColor`. `@statebloom/ui` ships no icon catalog; the page's `User`, `Calendar`, `ArrowLeft`
 * and `ArrowRight` take the place of the elements' own glyphs. A section that shows an icon calls
 * `icon('Download', { size: 'sm' })` from `@statebloom/view` with one of these names.
 *
 * `ArrowLeft` and `ArrowRight` are directional, so the date picker's month buttons mirror under
 * right-to-left.
 */
export function registerGalleryIcons(): void {
  registerIcons({
    ArrowLeft: {
      directional: true,
      fragment: svg`<path d="M19 12H5" /><path d="m11 6-6 6 6 6" />`,
    },
    ArrowRight: {
      directional: true,
      fragment: svg`<path d="M5 12h14" /><path d="m13 6 6 6-6 6" />`,
    },
    Calendar: svg`<rect x="3" y="5" width="18" height="16" rx="2" /><path d="M3 10h18" /><path d="M8 3v4" /><path d="M16 3v4" />`,
    Download: svg`<path d="M12 4v11" /><path d="m7 11 5 5 5-5" /><path d="M5 20h14" />`,
    Plus: svg`<path d="M12 5v14" /><path d="M5 12h14" />`,
    User: svg`<circle cx="12" cy="8" r="4" /><path d="M4 21a8 8 0 0 1 16 0" />`,
  });
}
