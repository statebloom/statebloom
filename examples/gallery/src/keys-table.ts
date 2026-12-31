// The keyboard table under a section's demo. Plain markup: the keys come from `GallerySection.keys`,
// the one source the docs' component pages read too (site/scripts/lib/gallery-keys.mjs).
import { html, type TemplateResult } from '@statebloom/view';
import type { GalleryKey } from './section.js';

/** The table for `keys`, with a visible "Keyboard" heading that also names it. */
export function keysTable(sectionId: string, keys: readonly GalleryKey[]): TemplateResult {
  const headingId = `${sectionId}-keys`;
  return html`<div class="gallery-keys" data-testid=${`gallery.keys.${sectionId}`}>
    <h3 id=${headingId} class="sb-heading sb:text-sm sb:text-text-muted">Keyboard</h3>
    <table aria-labelledby=${headingId}>
      <thead>
        <tr>
          <th scope="col">Keys</th>
          <th scope="col">Action</th>
        </tr>
      </thead>
      <tbody>
        ${keys.map(
          (entry) =>
            html`<tr>
              <th scope="row"><kbd>${entry.keys}</kbd></th>
              <td>${entry.action}</td>
            </tr>`
        )}
      </tbody>
    </table>
  </div>`;
}
