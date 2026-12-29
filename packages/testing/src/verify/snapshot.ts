// The `snapshot` of `statebloom-verify --browser --json`: `devSnapshot()` of the app's own `@statebloom/view/dev`, called
// in the first page after it loaded.
//
// Renders are measured from `installRuntimeProfiler()` on, and only in elements made after it. An app rarely calls it
// itself, so the dev server that verify starts adds a script which does, before those of index.html.

const DEV_ENTRY = '@statebloom/view/dev';
const PROFILER = 'virtual:statebloom-verify-profiler';

const profilerUrl = (base: string): string => `${base}@id/__x00__${PROFILER}`;

/** The Vite plugin that turns the measurement on. Only verify's own dev server gets it. */
export function measureRenders(): object {
  let base = '/';
  return {
    name: 'statebloom-verify-profiler',
    // Known from the start, or Vite would find it at the first request and reload the page.
    config: () => ({ optimizeDeps: { include: [DEV_ENTRY] } }),
    configResolved: (config: { readonly base: string }) => {
      ({ base } = config);
    },
    load: (id: string) =>
      id === `\0${PROFILER}`
        ? `import { installRuntimeProfiler } from '${DEV_ENTRY}'; installRuntimeProfiler();\n` +
          `export { devSnapshot } from '${DEV_ENTRY}';`
        : undefined,
    resolveId: (id: string) => (id === PROFILER ? `\0${PROFILER}` : undefined),
    transformIndexHtml: () => [
      {
        attrs: { src: profilerUrl(base), type: 'module' },
        injectTo: 'head-prepend',
        tag: 'script',
      },
    ],
  };
}

/**
 * The expression that reads the snapshot in a page of the dev server whose base path is `base`. It goes through the
 * script above: `/@id/@statebloom/view/dev` would be a second copy beside the one Vite bundled for the app, with nothing
 * in it.
 */
export const snapshotInPage = (base: string): string =>
  `import(${JSON.stringify(profilerUrl(base))}).then(({ devSnapshot }) => devSnapshot())`;
