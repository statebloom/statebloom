// Test-only helper for the overlay `*.browser.test.ts` files: bundles an entry script with Vite and
// serves its page under the policy, from a loopback origin. The `.test.` in the name keeps the
// compiled file out of the published package, and the name does not match Vitest's `*.test.ts`
// include.
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { build } from 'vite';

import { PAGE_POLICY } from '../content-security-policy.js';
import { servePolicyPage, type PolicyPage } from '../policy-page.test.support.js';

const here = dirname(fileURLToPath(import.meta.url));

export interface FixtureOptions {
  /** The page's stylesheet; it has none by default. */
  css?: string;
  /** Names of the Trusted Types policies `entry` creates itself. */
  trustedTypes?: readonly string[];
}

/** The absolute path of a module beside this file, for an entry script to import. */
export function overlaySource(file: string): string {
  return JSON.stringify(join(here, file));
}

/** Bundles `entry` (module source) and serves it as the only script of `body`'s page. The entry
 * sets `window.ready = true` once it has run. */
export async function serveFixture(
  entry: string,
  body = '',
  { css = '', trustedTypes = [] }: FixtureOptions = {}
): Promise<PolicyPage> {
  const entryFile = join(mkdtempSync(join(tmpdir(), 'sb-overlay-fixture-')), 'entry.ts');
  writeFileSync(entryFile, entry);
  const result = await build({
    configFile: false,
    envFile: false,
    logLevel: 'silent',
    root: here,
    build: { write: false, target: 'esnext', minify: false, rollupOptions: { input: entryFile } },
  });
  const outputs = (Array.isArray(result) ? result : [result]).flatMap((r) =>
    'output' in r ? r.output : []
  );
  const chunk = outputs.find((o) => o.type === 'chunk' && o.isEntry);
  if (chunk?.type !== 'chunk') throw new Error('vite produced no chunk');
  const page = `<!doctype html><meta charset="utf-8"><title>overlay fixture</title>
<link rel="stylesheet" href="/fixture.css">
<script type="module" src="/bundle.js"></script>${body}`;
  const policy = {
    ...PAGE_POLICY,
    'trusted-types': [...PAGE_POLICY['trusted-types'], ...trustedTypes],
  };
  return servePolicyPage(
    { '/': page, '/bundle.js': chunk.code, '/fixture.css': css },
    { policy: () => policy }
  );
}
