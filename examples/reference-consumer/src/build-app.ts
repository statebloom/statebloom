// Builds the page and the store worker of the app, for the browser tests here and in
// examples/reference-server. This module also runs from `dist`, so it names the sources by `../src`.
import { fileURLToPath } from 'node:url';
import { build } from 'vite';
import { engineSwap } from './engine-swap';

const source = (name: string): string => fileURLToPath(new URL(`../src/${name}`, import.meta.url));
const TYPES: Record<string, string> = {
  html: 'text/html',
  js: 'text/javascript',
  wasm: 'application/wasm',
};

/** The content type of a file of {@link buildApp}, by its path. */
export const contentTypeOf = (path: string): string =>
  TYPES[path === '/' ? 'html' : (path.split('.').at(-1) ?? '')] ?? 'application/octet-stream';

/** The files of the app by their path: `/` for the page, and `/worker.js`, which it starts. */
export async function buildApp(): Promise<Map<string, string | Uint8Array>> {
  const built = await build({
    build: {
      minify: false,
      rollupOptions: {
        input: { page: source('page.ts'), worker: source('store.worker.ts') },
        output: { entryFileNames: '[name].js' },
      },
      target: 'esnext',
      write: false,
    },
    configFile: false,
    envFile: false,
    logLevel: 'silent',
    // Spike (#1019): the store of another engine, by `SPIKE_ENGINE`.
    plugins: [engineSwap()],
    root: source('.'),
  });
  const files = new Map<string, string | Uint8Array>([
    ['/', '<!doctype html><title>Marks</title><script type="module" src="/page.js"></script>'],
  ]);
  for (const result of [built].flat()) {
    for (const file of 'output' in result ? result.output : []) {
      files.set(`/${file.fileName}`, file.type === 'chunk' ? file.code : file.source);
    }
  }
  return files;
}
