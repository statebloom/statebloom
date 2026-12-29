// @vitest-environment node
//
// The production gate must read the bare `process.env.NODE_ENV` expression: text-replacing bundlers
// (`@rollup/plugin-replace`) match that exact text only. The source is bundled in memory with no
// define, the text is substituted by hand, and the result runs in a context with no `process`.
import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createContext, runInContext } from 'node:vm';
import { buildSync } from 'esbuild';
import { describe, expect, it } from 'vitest';

const tracePath = resolve(dirname(fileURLToPath(import.meta.url)), 'trace.ts');

interface Probe {
  gaugeEvents: number;
  passthrough: boolean;
  sourceCalls: number;
  spanEvents: number;
  spanType: string;
}

function bundle(): string {
  // `neutral` platform: esbuild must not define `process.env.NODE_ENV` itself.
  const result = buildSync({
    entryPoints: [tracePath],
    bundle: true,
    write: false,
    format: 'iife',
    globalName: 'trace',
    platform: 'neutral',
    target: 'es2022',
  });
  const [file] = result.outputFiles;
  if (file === undefined) throw new Error('esbuild produced no output');
  return file.text;
}

const driver = `
;(() => {
  const events = [];
  const sink = (e) => events.push(e);
  const source = { query: async () => ({ rows: [], count: 0 }), subscribe: () => () => {} };
  const wrapped = trace.instrument('probe', source, sink);
  wrapped.query({});
  const span = trace.startSpan('probe', 'op', {}, sink);
  const spanType = typeof span;
  span?.end();
  const afterSpan = events.length;
  trace.recordGauge('probe', 'queue', 1, sink);
  return {
    passthrough: wrapped === source,
    spanType,
    spanEvents: afterSpan,
    gaugeEvents: events.length - afterSpan,
    sourceCalls: events.length,
  };
})()
`;

function run(code: string): Probe {
  return runInContext(`${code}\n${driver}`, createContext({ Date, Math })) as Probe;
}

describe('observe production gate in a text-replace bundle', () => {
  it('trace.ts contains the bare `process.env.NODE_ENV` expression', () => {
    const text = readFileSync(tracePath, 'utf8');
    expect(text).toContain('process.env.NODE_ENV');
    expect(text).not.toContain("process.env['NODE_ENV']");
  });

  it('default instrument() is pass-through after a text-only replacement of `process.env.NODE_ENV`', () => {
    const code = bundle().replaceAll('process.env.NODE_ENV', '"production"');
    expect(code).toContain('"production"');
    const probe = run(code);
    expect(probe.passthrough).toBe(true);
    expect(probe.spanType).toBe('undefined');
    expect(probe.spanEvents).toBe(0);
    expect(probe.gaugeEvents).toBe(0);
    expect(probe.sourceCalls).toBe(0);
  });

  it('an unbundled host with no `process` falls back to non-production: tracing stays on', () => {
    const probe = run(bundle());
    expect(probe.passthrough).toBe(false);
    expect(probe.spanType).toBe('object');
    expect(probe.spanEvents).toBe(1);
    expect(probe.gaugeEvents).toBe(1);
  });

  it('the Node path with NODE_ENV=test is unchanged: tracing is on', () => {
    expect(process.env.NODE_ENV).toBe('test');
    const probe = run(`var process = { env: { NODE_ENV: 'test' } };\n${bundle()}`);
    expect(probe.passthrough).toBe(false);
    expect(probe.spanEvents).toBe(1);
  });
});
