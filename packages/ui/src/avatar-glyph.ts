// The fallback glyph `<sb-avatar>` draws when the host's catalog has no `User` icon, so that an avatar
// from plain HTML shows something without one.
import { iconClass, html, type IconSize, type TemplateResult } from '@statebloom/view';

/** A decorative person in the colour of the text around it, sized like an icon. */
export function avatarGlyph(size: IconSize): TemplateResult {
  return html`<svg
    class=${iconClass({ size })}
    viewBox="0 0 24 24"
    fill="none"
    stroke="currentColor"
    stroke-width="2"
    stroke-linecap="round"
    stroke-linejoin="round"
    aria-hidden="true"
    data-avatar-glyph
  >
    <path d="M7 8a5 5 0 1 0 10 0a5 5 0 1 0-10 0M20 21a8 8 0 0 0-16 0" />
  </svg>`;
}
