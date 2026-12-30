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
  spanEvents: number;
  spanType: string;
  tracedEvents: number;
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

// `traced()` emits after its op settles, so the driver is async.
const driver = (options: string): string => `
;(async () => {
  const events = [];
  const sink = (e) => events.push(e);
  const options = ${options};
  const source = { query: async () => ({ rows: [], count: 0 }), subscribe: () => () => {} };
  const wrapped = trace.instrument('probe', source, sink, options);
  const span = trace.startSpan('probe', 'op', {}, sink, options);
  const spanType = typeof span;
  span?.end();
  const spanEvents = events.length;
  trace.recordGauge('probe', 'queue', 1, sink, options);
  const gaugeEvents = events.length - spanEvents;
  await trace.traced('probe', 'op', {}, sink, async () => 1, options);
  const tracedEvents = events.length - spanEvents - gaugeEvents;
  return { passthrough: wrapped === source, spanType, spanEvents, gaugeEvents, tracedEvents };
})()
`;

function run(code: string, options = '{}'): Promise<Probe> {
  return runInContext(
    `${code}\n${driver(options)}`,
    createContext({ Date, Math })
  ) as Promise<Probe>;
}

describe('observe production gate in a text-replace bundle', () => {
  it('trace.ts contains the bare `process.env.NODE_ENV` expression', async () => {
    const text = readFileSync(tracePath, 'utf8');
    expect(text).toContain('process.env.NODE_ENV');
    expect(text).not.toContain("process.env['NODE_ENV']");
  });

  it('default instrument() is pass-through after a text-only replacement of `process.env.NODE_ENV`', async () => {
    const code = bundle().replaceAll('process.env.NODE_ENV', '"production"');
    expect(code).toContain('"production"');
    const probe = await run(code);
    expect(probe.passthrough).toBe(true);
    expect(probe.spanType).toBe('undefined');
    expect(probe.spanEvents).toBe(0);
    expect(probe.gaugeEvents).toBe(0);
    expect(probe.tracedEvents).toBe(0);
  });

  it('an unbundled host with no `process` records nothing by default', async () => {
    const probe = await run(bundle());
    expect(probe.passthrough).toBe(true);
    expect(probe.spanType).toBe('undefined');
    expect(probe.spanEvents).toBe(0);
    expect(probe.gaugeEvents).toBe(0);
  });

  it.each(['{ enabled: true }', '{ sampleRate: 1 }'])(
    'an unbundled host with no `process` records with %s',
    async (options) => {
      const probe = await run(bundle(), options);
      expect(probe.passthrough).toBe(false);
      expect(probe.spanEvents).toBe(1);
      expect(probe.gaugeEvents).toBe(1);
      expect(probe.tracedEvents).toBe(1);
    }
  );

  it('a development build, replaced to text, records by default', async () => {
    const probe = await run(bundle().replaceAll('process.env.NODE_ENV', '"development"'));
    expect(probe.passthrough).toBe(false);
    expect(probe.spanType).toBe('object');
    expect(probe.spanEvents).toBe(1);
    expect(probe.gaugeEvents).toBe(1);
  });

  it('the Node path with NODE_ENV=test is unchanged: tracing is on', async () => {
    expect(process.env.NODE_ENV).toBe('test');
    const probe = await run(`var process = { env: { NODE_ENV: 'test' } };\n${bundle()}`);
    expect(probe.passthrough).toBe(false);
    expect(probe.spanEvents).toBe(1);
  });
});
