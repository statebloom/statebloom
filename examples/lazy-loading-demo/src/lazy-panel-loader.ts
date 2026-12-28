// The interaction-triggered lazy-loading demo: a `defineView` host with a "Load" button that
// dynamically imports and registers `heavy-panel.ts` through `@statebloom/view/async`'s
// `createLazyComponent`, rendering its pending/error/success states accessibly and moving focus to
// the newly available region once it exists.
// The docgen-example:start/:end pair below is extracted verbatim into the generated API
// reference's `createLazyComponent` entry by `site/scripts/lib/doc-examples.mjs`. It must stay
// real, working code (lazy-panel-loader.test.ts exercises every function in it directly) so the
// published example cannot drift from the `createLazyComponent` contract. Do not remove or rename
// the markers without updating the site's EXAMPLE_SOURCES registry.
// docgen-example:start createLazyComponent
import { createRef, defineView, html, nothing, ref, signal } from '@statebloom/view';
import { createLazyComponent, type LazyComponent } from '@statebloom/view/async';

/**
 * The demo's own loader: a dynamic `import()` of the code-split chunk, then the imported module's own
 * explicit-registration factory, following the "explicit register over module side effect"
 * convention `hello-counter.ts` uses for the scaffold's own demo component. This is the value a
 * real app passes to `createLazyComponent` directly; the demo names it separately so
 * `defineLazyPanelLoader` (the real, production entry point) reads as ordinary usage, not a special
 * test-only shape.
 */
export async function loadHeavyPanel(): Promise<CustomElementConstructor> {
  const { defineHeavyPanel } = await import('./heavy-panel.js');
  return defineHeavyPanel();
}

// Module-scope singleton: every `<sb-lazy-panel-loader>` instance mounted on the page shares one
// `LazyComponent`. Clicking "Load" on any of them imports and registers the heavy panel at most
// once, however many independently mounted host elements race the same trigger; see
// `lazy-panel-loader.test.ts`'s "dedup across independently-mounted host instances" case.
const sharedHeavyPanel: LazyComponent<CustomElementConstructor> =
  createLazyComponent(loadHeavyPanel);

export const LAZY_PANEL_LOADER_TAG = 'sb-lazy-panel-loader';

/**
 * Build the host element's class against an explicit `lazy`: the seam this module's own tests use to
 * drive the pending/error/retry UI deterministically (a `LazyComponent` whose loader the test
 * controls) without depending on a real dynamic import's timing. {@link defineLazyPanelLoader} below
 * is the real, production entry point, wired to the shared singleton and the default renderer.
 */
export function createLazyPanelLoaderElement(
  elementTag: `${string}-${string}`,
  lazy: LazyComponent<CustomElementConstructor>
): CustomElementConstructor {
  return defineView({
    tag: elementTag,
    state: () => {
      const attempted = signal(false);
      const panelHostRef = createRef<HTMLDivElement>();
      const trigger = (): void => {
        // `aria-disabled` does not stop clicks, so a click during the load is ignored here.
        if (attempted.peek() && lazy.loading.peek()) return;
        attempted.set(true);
        lazy
          .load()
          .then(() => panelHostRef.value?.focus())
          .catch(() => {
            // The `error` signal (read in the template below) already surfaces the failure for
            // render; nothing further to do in this fire-and-forget UI trigger.
          });
      };
      return { attempted, panelHostRef, trigger };
    },
    template: ({ attempted, panelHostRef, trigger }) => {
      const loading = attempted() && lazy.loading();
      const failed = attempted() && !loading && lazy.error() !== undefined;
      if (!attempted() || loading || failed) {
        // One button for all three states: it stays mounted, so focus stays on it while the panel
        // loads and after a failure. `aria-disabled` rather than `disabled`, which would drop focus.
        // role="status" with aria-live="polite" announces the wait without interrupting;
        // role="alert" is assertive, since a failure does warrant interrupting. Retry reuses
        // `trigger`: a `load()` after a failed attempt starts a new one.
        return html`
          ${loading ? html`<p role="status" aria-live="polite">Loading heavy panel…</p>` : nothing}
          ${
            failed
              ? html`<p role="alert">Couldn't load the heavy panel. Please try again.</p>`
              : nothing
          }
          <button type="button" aria-disabled=${loading ? 'true' : 'false'} @click=${trigger}>
            ${failed ? 'Retry' : 'Load heavy panel'}
          </button>
        `;
      }
      // Focus moves to the newly available region once it exists (the `trigger` handler above,
      // after `lazy.load()` resolves). `tabindex="-1"` makes the otherwise non-interactive
      // container a valid, non-tab-stop focus target for that one-time, script-driven move.
      return html`
        <div data-testid="heavy-panel-host" tabindex="-1" ${ref(panelHostRef)}>
          <sb-heavy-panel></sb-heavy-panel>
        </div>
      `;
    },
  });
}
// docgen-example:end createLazyComponent

/** Register the demo's interaction-triggered lazy loader against the shared, module-scope
 * `LazyComponent`. Idempotent via `defineView`/`defineElement`. */
export function defineLazyPanelLoader(
  elementTag: `${string}-${string}` = LAZY_PANEL_LOADER_TAG
): CustomElementConstructor {
  return createLazyPanelLoaderElement(elementTag, sharedHeavyPanel);
}
