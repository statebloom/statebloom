// The shape of one gallery section. Each file in src/sections/ exports one `section` of this type;
// README.md ("Adding a section") is the guide.
import type { TemplateResult } from '@statebloom/view/view';

export type GalleryGroup =
  | 'Actions'
  | 'Forms'
  | 'Selection'
  | 'Overlays'
  | 'Navigation'
  | 'Data display'
  | 'Feedback'
  | 'Layout';

/** One row of a section's keyboard table. */
export interface GalleryKey {
  /** What the key or chord does, as a sentence fragment: 'Move to the next tab.' */
  readonly action: string;
  /** The key or chord as written on a keycap: 'Arrow Down', 'Shift+Tab'. Alternatives share a cell: 'Enter or Space'. */
  readonly keys: string;
}

export interface GallerySection {
  readonly group: GalleryGroup;
  /** kebab-case, unique, equal to the file name and the `@statebloom/ui` module name: 'button', 'radio-card'. */
  readonly id: string;
  /**
   * The keys that operate the primitive, read from its key handling, shown as a table under the demo
   * and in the docs' component pages. Written as plain string literals: the docs build reads the
   * array without running the section. Omit it for a primitive nothing in the demo can focus.
   */
  readonly keys?: readonly GalleryKey[];
  /** Import specifier a reader copies: '@statebloom/ui/button'. */
  readonly module: string;
  /** Called once. Returns the demo; it may close over signals for interactive state. */
  render(): TemplateResult;
  /** One sentence saying what the primitive is. */
  readonly summary: string;
  readonly title: string;
}
