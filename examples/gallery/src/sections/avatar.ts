import { type AvatarSize, defineAvatar } from '@statebloom/ui/avatar';
import { html } from '@statebloom/view';
import type { GallerySection } from '../section.js';

// A silhouette drawn in theme tokens, so the demo follows the theme. An inline SVG would need no
// request, but `<sb-avatar>` takes an image URL, so the SVG is a `data:` image; it is not governed
// by `style-src`. A `data:` image cannot read CSS variables, so the token values are read from the
// computed style when the section renders. `?theme=` fixes the theme at load, so they stay current.
function silhouetteSrc(): string {
  const style = getComputedStyle(document.documentElement);
  const background = style.getPropertyValue('--sb-accent-soft').trim();
  const figure = style.getPropertyValue('--sb-accent-soft-text').trim();
  return `data:image/svg+xml,${encodeURIComponent(
    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 48 48"><rect width="48" height="48" fill="${background}"/><circle cx="24" cy="19" r="8" fill="${figure}"/><path d="M8 48a16 16 0 0 1 32 0z" fill="${figure}"/></svg>`
  )}`;
}

const SIZES: ReadonlyArray<[AvatarSize, string]> = [
  ['sm', 'Small'],
  ['md', 'Medium'],
  ['lg', 'Large'],
];

export const section: GallerySection = {
  id: 'avatar',
  title: 'Avatar',
  group: 'Data display',
  module: '@statebloom/ui/avatar',
  summary: 'A round image that falls back to initials, in three sizes.',
  render: () => {
    defineAvatar(); // registers <sb-avatar>
    const src = silhouetteSrc();
    return html`<div class="sb-stack">
      <div class="sb-stack">
        <h3 class="sb-heading sb:text-sm sb:text-text-muted">Image</h3>
        <div class="sb-cluster">
          ${SIZES.map(
            ([size, label]) =>
              html`<sb-avatar
                alt="${label} avatar, a generic silhouette"
                size=${size}
                src=${src}
              ></sb-avatar>`
          )}
        </div>
      </div>
      <div class="sb-stack">
        <h3 class="sb-heading sb:text-sm sb:text-text-muted">Initials fallback</h3>
        <div class="sb-cluster">
          ${SIZES.map(
            ([size, label]) =>
              html`<sb-avatar
                alt="${label} avatar of Daniel Reyes"
                initials="DR"
                size=${size}
              ></sb-avatar>`
          )}
        </div>
      </div>
      <div class="sb-stack">
        <h3 class="sb-heading sb:text-sm sb:text-text-muted">Icon fallback</h3>
        <div class="sb-cluster">
          ${SIZES.map(
            ([size, label]) =>
              html`<sb-avatar alt="${label} avatar of a guest" size=${size}></sb-avatar>`
          )}
        </div>
      </div>
      <div class="sb-stack">
        <h3 class="sb-heading sb:text-sm sb:text-text-muted">Decorative, beside a visible name</h3>
        <div class="sb-cluster">
          <sb-avatar initials="PN"></sb-avatar>
          <span>Priya Nair</span>
        </div>
      </div>
    </div>`;
  },
};
