// The "heavy" component `lazy-panel-loader.ts` code-splits out via `import('./heavy-panel.js')`.
// In a real app this would be something worth deferring (a rich text editor, a charting library,
// an admin-only panel) kept out of the initial bundle. This demo keeps the payload trivial on
// purpose: what it demonstrates is the loading contract (`createLazyComponent`), not the size of
// any particular chunk.
//
// Exposed as a function rather than registered at module load, following the "explicit register
// over module side effect" convention of `create-statebloom`'s scaffold demo (`hello-counter.ts`).
// `lazy-panel-loader.ts`'s loader calls this explicitly after the dynamic import resolves.
import { defineView, html } from '@statebloom/view';

/** Tag the demo's lazily-loaded panel registers under. */
export const HEAVY_PANEL_TAG = 'sb-heavy-panel';

/** Register the demo's lazily-loaded panel and return its generated class. Idempotent via
 * `defineView`/`defineElement`: re-registering the exact same call is a no-op. */
export function defineHeavyPanel(
  elementTag: `${string}-${string}` = HEAVY_PANEL_TAG
): CustomElementConstructor {
  return defineView({
    tag: elementTag,
    state: () => ({}),
    template: () => html`<p>Heavy panel loaded.</p>`,
  });
}

declare global {
  interface HTMLElementTagNameMap {
    'sb-heavy-panel': HTMLElement;
  }
}
