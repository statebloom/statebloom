import { svelte } from '@sveltejs/vite-plugin-svelte';
import { playwright } from '@vitest/browser-playwright';
import { defineConfig, mergeConfig } from 'vitest/config';
import { browserModeConfig } from '../../vitest.browser-mode.ts';
import rootConfig from '../../vitest.config.ts';
import { solidSamples, vueSamples } from './sample-compilers.ts';

// Two projects. `conformance.test.ts` and `contract.browser.test.ts` run in Node: the root config
// with the Svelte plugin, since React and Vue are driven there through plain `createElement`/`h`
// render functions, and a Svelte component has no runtime authoring form. `samples.test.ts`, the
// framework samples of the docs, runs in Vitest Browser Mode, in each engine of STATEBLOOM_ENGINES:
// the elements are form controls, which happy-dom cannot host (it has no `attachInternals`). So does
// `live-children.test.ts`, because ADR-0017 does not accept happy-dom as proof of slots.
const IN_BROWSERS = ['src/samples.test.ts', 'src/live-children.test.ts'];

const node = mergeConfig(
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

// The browser project of the shared setup, for those files alone.
const browser = browserModeConfig(import.meta.url, playwright()).test!.projects![1] as ReturnType<
  typeof defineConfig
>;

export default defineConfig({
  test: {
    projects: [
      {
        ...node,
        test: { ...node.test, name: 'node', exclude: [...node.test!.exclude!, ...IN_BROWSERS] },
      },
      mergeConfig(
        { ...browser, test: { ...browser.test, include: IN_BROWSERS } },
        {
          // Found late, these would make Vite reload the page in the middle of a run.
          optimizeDeps: {
            include: [
              'lit',
              'lit/directives/keyed.js',
              'lit/directives/ref.js',
              'lit/directives/repeat.js',
              'lit/static-html.js',
              'preact',
              'preact/hooks',
              'preact/jsx-dev-runtime',
              'preact/test-utils',
              'solid-js/h',
            ],
          },
          plugins: [svelte(), vueSamples(), solidSamples()],
        }
      ),
    ],
  },
});
