// Spike for #1019, never merged: a Vite plugin that gives this example the store module of another engine, from
// examples/engine-spike. `SPIKE_ENGINE` is `sqlite`, `tanstack`, or absent for the example's own.
import { fileURLToPath } from 'node:url';
import type { Plugin } from 'vite';

declare const process: { env: Record<string, string | undefined> };

export function engineSwap(engine = process.env['SPIKE_ENGINE']): Plugin {
  return {
    enforce: 'pre',
    name: 'engine-swap',
    resolveId(source, importer) {
      if (engine === undefined || !/(?:^|\/)bookmark-store$/.test(source)) return null;
      if (importer?.includes('/reference-consumer/src/') !== true) return null;
      const path = `../../engine-spike/src/${engine}/reference-store.ts`;
      return fileURLToPath(new URL(path, import.meta.url));
    },
  };
}
