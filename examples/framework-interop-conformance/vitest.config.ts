import { svelte } from '@sveltejs/vite-plugin-svelte';
import { defineConfig, mergeConfig } from 'vitest/config';
import rootConfig from '../../vitest.config.ts';

// Inherits the root config's `src/**/*.{test,spec}` include (resolved relative to this package),
// same shape as examples/react-kernel-demo. The one addition is the Svelte plugin: React and Vue
// are both driven here through plain `createElement`/`h` render functions, which esbuild and the
// bare runtime handle, but a Svelte component has no runtime authoring form and must be compiled,
// so the plugin is required.
export default mergeConfig(
  rootConfig,
  defineConfig({
    plugins: [svelte()],
    // Svelte ships separate server and client builds behind export conditions. Without `browser`
    // selected, `mount()` resolves to the server build and throws `lifecycle_function_unavailable`.
    // The tests are DOM tests (happy-dom), so the browser condition is the correct one.
    resolve: { conditions: ['browser'] },
    test: {
      // Solid has the same server/client split, but `resolve.conditions` alone does not reach it:
      // vitest externalises `solid-js` to Node's own resolver, which picks the `node` condition, so
      // `solid-js/web`'s `render` would run against the server `solid-js` core and throw
      // "Client-only API called on the server side". Inlining routes it through Vite's resolver and
      // the `browser` condition above, the same thing vite-plugin-solid does.
      // Lit and `@statebloom/view` (which imports `lit-html`) go through the same resolver too: left
      // to Node, the workspace package loads lit-html's `node` build while the Lit host's own
      // `lit` import loads the `development` one, and two copies of lit-html warn "Multiple
      // versions of Lit loaded".
      server: {
        deps: {
          inline: [/solid-js/, /\/lit(-html|-element)?\//, /@lit\//, /@statebloom\/(view|ui)/],
        },
      },
    },
  })
);
