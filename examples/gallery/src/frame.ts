// The frame around one section: heading, summary, import specifier, an empty demo host and, when the
// section declares keys, the keyboard table under the demo. main.ts renders the demo into the host.
import { html, nothing, type TemplateResult } from '@statebloom/view';
import { keysTable } from './keys-table.js';
import type { GallerySection } from './section.js';

/** Class of the element a section's demo is rendered into. */
export const DEMO_CLASS = 'gallery-demo';

export function sectionFrame(section: GallerySection): TemplateResult {
  const headingId = `${section.id}-title`;
  return html`<section
    id=${section.id}
    class="gallery-section"
    data-testid=${`gallery.section.${section.id}`}
    aria-labelledby=${headingId}
  >
    <h2 id=${headingId}>${section.title}</h2>
    <p class="gallery-summary">${section.summary}</p>
    <p class="gallery-module"><code>${section.module}</code></p>
    <div class=${DEMO_CLASS}></div>
    ${section.keys === undefined ? nothing : keysTable(section.id, section.keys)}
  </section>`;
}
