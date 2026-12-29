// The glyphs `<sb-callout>` draws. They are not names in the icon catalog: the catalog is the host's,
// and a callout from plain HTML has to show which tone it has without one. Each tone has its own shape,
// so the tones differ without colour.
import { html, svg, type TemplateResult } from '@statebloom/view';

export type CalloutGlyph = 'close' | 'destructive' | 'info' | 'neutral' | 'success' | 'warning';

const glyphs: Record<CalloutGlyph, TemplateResult> = {
  close: svg`<path d="M18 6 6 18M6 6l12 12" />`,
  destructive: svg`<path d="M7.9 2h8.2L22 7.9v8.2L16.1 22H7.9L2 16.1V7.9ZM12 8v4M12 16h.01" />`,
  info: svg`<circle cx="12" cy="12" r="10" /><path d="M12 16v-4M12 8h.01" />`,
  neutral: svg`<path d="M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2Z" />`,
  success: svg`<circle cx="12" cy="12" r="10" /><path d="m9 12 2 2 4-4" />`,
  warning: svg`<path d="m21.7 18-8-14a2 2 0 0 0-3.4 0l-8 14A2 2 0 0 0 4 21h16a2 2 0 0 0 1.7-3ZM12 9v4M12 17h.01" />`,
};

/** A decorative 20px glyph in the colour of the text around it. */
export function calloutGlyph(name: CalloutGlyph): TemplateResult {
  return html`<svg
    class="sb:size-5 sb:shrink-0 sb:stroke-icon"
    viewBox="0 0 24 24"
    fill="none"
    stroke="currentColor"
    stroke-width="2"
    stroke-linecap="round"
    stroke-linejoin="round"
    aria-hidden="true"
    focusable="false"
    data-callout-glyph=${name}
  >
    ${glyphs[name]}
  </svg>`;
}
