// @vitest-environment node
// Node only: compares with Node's own URL parser, without a DOM, and reads a production bundle.
import { build } from 'esbuild';
import { dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { isScriptUrl } from './safe-url.js';
import { parsesAsScriptUrl, urlCases } from './safe-url.test.support.js';

const here = dirname(fileURLToPath(import.meta.url));

async function bundle(nodeEnv: 'development' | 'production'): Promise<string> {
  const { outputFiles } = await build({
    stdin: {
      contents: `export { safeUrl } from './safe-url.js';`,
      resolveDir: here,
      loader: 'ts',
    },
    bundle: true,
    format: 'esm',
    minifySyntax: true,
    write: false,
    logLevel: 'silent',
    define: { 'process.env.NODE_ENV': JSON.stringify(nodeEnv) },
  });
  return outputFiles[0]!.text;
}

describe('safeUrl in Node', () => {
  it('agrees with new URL() for every generated URL, with no DOM', () => {
    expect(typeof document).toBe('undefined');
    expect(urlCases().filter((url) => isScriptUrl(url) !== parsesAsScriptUrl(url))).toEqual([]);
  });

  it('a production bundle still refuses, and has no diagnostic text', async () => {
    const output = await bundle('production');
    expect(output).toContain('vbscript');
    expect(output).not.toMatch(/SB208|refused|diagnostics|console/);
  });

  it('a development bundle has the diagnostic (positive control)', async () => {
    expect(await bundle('development')).toMatch(/SB208[^]*refused/);
  });
});
