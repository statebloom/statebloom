// The devtools sample of the docs site's Tools page (site/src/pages/tools.astro), a `docgen-example`
// region (site/scripts/lib/doc-examples.mjs) the page prints as is. tools.test.ts checks that it
// installs the panels.
import type { LocalStore } from '@statebloom/store';

// Vite (and Vitest) define `import.meta.env.DEV`; this example package does not load Vite's client
// types, so it declares the one field the sample reads, in the same shape as `vite/client`.
declare global {
  interface ImportMetaEnv {
    readonly DEV: boolean;
  }
  interface ImportMeta {
    readonly env: ImportMetaEnv;
  }
}

/** Install the devtools over `myLocalStore` the way an application's entry module does. */
export async function startDevtools<V extends object>(myLocalStore: LocalStore<V>): Promise<void> {
  // docgen-example:start devtools
  if (import.meta.env.DEV) {
    const { installStatebloomDevtools, createLocalStoreIntentLogSource } =
      await import('@statebloom/devtools');
    installStatebloomDevtools({ timeTravel: createLocalStoreIntentLogSource(myLocalStore) });
  }
  // docgen-example:end devtools
}
