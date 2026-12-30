import { readFileSync } from 'node:fs';
import { Session } from 'node:inspector/promises';
import { SourceMap } from 'node:module';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { createTraceBuffer } from './buffer.js';
import { criticalPath } from './critical-path.js';
import {
  cpuSplit,
  fromJsSelfProfile,
  fromV8CpuProfile,
  createSourceMapResolver,
  toCollapsedStacks,
  toSpeedscope,
  type CpuFrame,
  type CpuProfile,
  type CpuSample,
  type LoadedSourceMap,
  type SpeedscopeFile,
  type V8CpuProfile,
} from './cpu.js';
import { redact } from './redact.js';
import { traced, type TraceEvent } from './trace.js';

function span(
  spanId: string,
  t: number,
  durationMs: number,
  extra: { boundary?: string; op?: string; parentSpanId?: string; queuedMs?: number } = {}
): TraceEvent {
  return {
    boundary: extra.boundary ?? 'main',
    op: extra.op ?? spanId,
    params: redact({}),
    t,
    durationMs,
    ok: true,
    traceId: 'T',
    spanId,
    ...(extra.parentSpanId === undefined ? {} : { parentSpanId: extra.parentSpanId }),
    ...(extra.queuedMs === undefined ? {} : { queuedMs: extra.queuedMs }),
  };
}

// A busy sample of `frames`, labelled by their names.
function framed(t: number, durationMs: number, frames: ReadonlyArray<CpuFrame>): CpuSample {
  return { t, durationMs, frames, stack: frames.map((frame) => frame.name) };
}

// One sample per ms over [from, to): `stack` for busy, [] for idle.
function samples(from: number, to: number, stack: ReadonlyArray<string>): CpuSample[] {
  return Array.from({ length: to - from }, (_, i) => ({ t: from + i, durationMs: 1, stack }));
}

function burnCpu(ms: number): void {
  const end = performance.now() + ms;
  while (performance.now() < end) {
    // spin: on-CPU time for the profiler to sample
  }
}

describe('cpuSplit', () => {
  it('splits each step into sampled CPU and the off-CPU remainder', () => {
    // root [0,100] → compute [10,40], wait [40,90]; root's own time is [0,10] and [90,100].
    const path = criticalPath(
      [
        span('root', 0, 100),
        span('compute', 10, 30, { parentSpanId: 'root' }),
        span('wait', 40, 50, { parentSpanId: 'root', queuedMs: 0 }),
      ],
      'T'
    );
    const profile: CpuProfile = {
      samples: [...samples(0, 40, ['app', 'compute']), ...samples(40, 100, [])],
    };
    const split = cpuSplit(path!, profile).map((s) => [s.step.event.spanId, s.cpuMs, s.offCpuMs]);
    expect(split).toEqual([
      ['root', 10, 10],
      ['compute', 30, 0],
      ['wait', 0, 50],
    ]);
  });

  it('reports no split for steps of another thread or outside the profile', () => {
    const path = criticalPath(
      [
        span('root', 0, 100),
        span('worker', 10, 30, { parentSpanId: 'root', boundary: 'store' }),
        span('late', 60, 40, { parentSpanId: 'root' }),
      ],
      'T'
    );
    const profile: CpuProfile = { boundaries: ['main'], samples: samples(0, 50, ['x']) };
    const byId = Object.fromEntries(
      cpuSplit(path!, profile).map((s) => [s.step.event.spanId, s.cpuMs])
    );
    expect(byId).toEqual({ root: undefined, worker: undefined, late: undefined });
  });

  it('labels queue wait and main-thread longtask wait as off-CPU causes', () => {
    const path = criticalPath(
      [
        span('root', 0, 100, { queuedMs: 10 }),
        span('blocked', 60, 0, { parentSpanId: 'root', op: 'blocked:longtask', queuedMs: 20 }),
      ],
      'T'
    );
    const causes = cpuSplit(path!, { samples: samples(-10, 100, []) }).map((s) => [
      s.step.event.spanId,
      s.offCpuCause,
    ]);
    expect(causes).toEqual([
      ['root', 'queued'],
      ['blocked', 'blocked-by-longtask'],
    ]);
  });

  it('attributes a real traced action from a V8 CPU profile: busy step on-CPU, timer wait off-CPU', async () => {
    const session = new Session();
    session.connect();
    await session.post('Profiler.enable');
    await session.post('Profiler.setSamplingInterval', { interval: 500 });
    await session.post('Profiler.start');
    const buffer = createTraceBuffer();
    // Sub-millisecond span starts, so consecutive steps do not overlap through `Date.now` rounding.
    const options = { enabled: true, now: () => performance.timeOrigin + performance.now() };
    await traced(
      'command',
      'act',
      {},
      buffer.sink,
      async (root) => {
        await traced('compute', 'busy', {}, buffer.sink, async () => burnCpu(80), {
          ...options,
          parent: root,
        });
        // A real timer: the profiler samples the real thread, so only a real idle wait is off-CPU.
        await traced(
          'io',
          'wait',
          {},
          buffer.sink,
          async () => {
            const { promise, resolve } = Promise.withResolvers<void>();
            setTimeout(resolve, 80);
            await promise;
          },
          { ...options, parent: root }
        );
      },
      options
    );
    const { profile } = await session.post('Profiler.stop');
    session.disconnect();
    // V8's profile clock is `process.hrtime`'s, in µs.
    const wallStart =
      performance.timeOrigin +
      performance.now() -
      (Number(process.hrtime.bigint()) / 1e6 - profile.startTime / 1000);

    const cpu = fromV8CpuProfile(profile, wallStart);
    const root = buffer.all().at(-1);
    const split = cpuSplit(criticalPath(buffer.all(), root?.traceId ?? '')!, cpu);
    const busy = split.find((s) => s.step.event.op === 'busy');
    const wait = split.find((s) => s.step.event.op === 'wait');
    expect(busy?.cpuMs).toBeGreaterThan((busy?.step.selfMs ?? 0) * 0.6);
    expect(wait?.offCpuMs).toBeGreaterThan((wait?.step.selfMs ?? 0) * 0.6);
    expect(toCollapsedStacks(cpu)).toContain('burnCpu');
  });
});

describe('profile conversion and export', () => {
  const v8: V8CpuProfile = {
    startTime: 1_000_000,
    endTime: 1_004_000,
    nodes: [
      { id: 1, callFrame: { functionName: '(root)', url: '', lineNumber: -1 }, children: [2, 4] },
      { id: 2, callFrame: { functionName: 'main', url: 'app.js', lineNumber: 0 }, children: [3] },
      { id: 3, callFrame: { functionName: '', url: 'app.js', lineNumber: 9 } },
      { id: 4, callFrame: { functionName: '(idle)', url: '', lineNumber: -1 } },
    ],
    samples: [3, 2, 4],
    timeDeltas: [1000, 1000, 1000],
  };

  it('converts V8 samples to wall-clock samples with idle as an empty stack', () => {
    const main = { name: 'main', url: 'app.js', line: 1 };
    const anonymous = { name: '(anonymous)', url: 'app.js', line: 10 };
    expect(fromV8CpuProfile(v8, 500).samples).toEqual([
      {
        t: 501,
        durationMs: 1,
        stack: ['main app.js:1', '(anonymous) app.js:10'],
        frames: [main, anonymous],
      },
      { t: 502, durationMs: 1, stack: ['main app.js:1'], frames: [main] },
      { t: 503, durationMs: 1, stack: [], frames: [] },
    ]);
  });

  it('converts JS Self-Profiling samples to wall-clock samples', () => {
    const profile = fromJsSelfProfile(
      {
        frames: [{ name: 'main', resourceId: 0, line: 3 }, { name: 'tick' }],
        resources: ['https://app.example/app.js'],
        stacks: [{ frameId: 0 }, { frameId: 1, parentId: 0 }],
        samples: [{ timestamp: 10, stackId: 1 }, { timestamp: 20 }],
      },
      1000,
      10
    );
    expect(profile.samples).toEqual([
      {
        t: 1010,
        durationMs: 10,
        stack: ['main https://app.example/app.js:3', 'tick'],
        frames: [{ name: 'main', url: 'https://app.example/app.js', line: 3 }, { name: 'tick' }],
      },
      { t: 1020, durationMs: 10, stack: [], frames: [] },
    ]);
  });

  it('exports on-CPU samples as a Speedscope sampled profile', () => {
    const file = toSpeedscope(fromV8CpuProfile(v8, 500), { name: 'act' });
    expect(file).toEqual({
      $schema: 'https://www.speedscope.app/file-format-schema.json',
      exporter: '@statebloom/observe',
      shared: {
        frames: [
          { name: 'main', file: 'app.js', line: 1 },
          { name: '(anonymous)', file: 'app.js', line: 10 },
        ],
      },
      profiles: [
        {
          type: 'sampled',
          name: 'act',
          unit: 'milliseconds',
          startValue: 501,
          endValue: 503,
          samples: [[0, 1], [0]],
          weights: [1, 1],
        },
      ],
    });
    // Every sample indexes a declared frame and has a weight, as the format requires.
    const [p] = file.profiles;
    expect(p?.samples.flat().every((i) => i < file.shared.frames.length)).toBe(true);
    expect(p?.weights).toHaveLength(p?.samples.length ?? -1);
  });

  it('exports on-CPU samples as collapsed stacks within a window', () => {
    const profile = fromV8CpuProfile(v8, 500);
    expect(toCollapsedStacks(profile)).toBe(
      'main app.js:1;(anonymous) app.js:10 1000\nmain app.js:1 1000'
    );
    expect(toCollapsedStacks(profile, { from: 502, to: 503 })).toBe('main app.js:1 1000');
  });

  it('collapsed stacks keep each stack share for sub-millisecond samples', () => {
    const profile: CpuProfile = {
      samples: [
        { t: 0, durationMs: 0.25, stack: ['main', 'a'] },
        { t: 0.25, durationMs: 0.25, stack: ['main', 'b'] },
        { t: 0.5, durationMs: 0.25, stack: ['main', 'b'] },
        { t: 0.75, durationMs: 0.25, stack: ['main', 'b'] },
      ],
    };
    // 0.25 ms vs 0.75 ms stays 1:3 (whole ms rounded up would read 1:1).
    expect(toCollapsedStacks(profile)).toBe('main;a 250\nmain;b 750');
  });
});

describe('Speedscope frame names and locations', () => {
  // A checkout under a path with a space, as `file:` URLs spell it.
  const ROOT = '/srv/data disk/repo';
  const at = (path: string): string => `file://${ROOT.replaceAll(' ', '%20')}/${path}`;
  const profile: V8CpuProfile = {
    startTime: 0,
    endTime: 3000,
    nodes: [
      { id: 1, callFrame: { functionName: '(root)', url: '', lineNumber: -1 }, children: [2, 5] },
      {
        id: 2,
        callFrame: {
          functionName: 'handle',
          url: at('packages/store/dist/core.js'),
          lineNumber: 41,
          columnNumber: 8,
        },
        children: [3, 4],
      },
      {
        id: 3,
        callFrame: { functionName: '', url: at('node_modules/db/index.js'), lineNumber: 2 },
      },
      {
        id: 4,
        callFrame: {
          functionName: 'nextTick',
          url: 'node:internal/process/task_queues',
          lineNumber: 76,
        },
      },
      { id: 5, callFrame: { functionName: '(garbage collector)', url: '', lineNumber: -1 } },
    ],
    samples: [3, 4, 5],
    timeDeltas: [1000, 1000, 1000],
  };

  it('names each frame by its function and carries its file and line relative to the root', () => {
    const expected = [
      { name: 'handle', file: 'packages/store/dist/core.js', line: 42, col: 9 },
      { name: '(anonymous)', file: 'node_modules/db/index.js', line: 3 },
      { name: 'nextTick', file: 'node:internal/process/task_queues', line: 77 },
      { name: '(garbage collector)' },
    ];
    const cpu = fromV8CpuProfile(profile, 0);
    expect(toSpeedscope(cpu, { root: ROOT }).shared.frames).toEqual(expected);
    // The root as a `file:` URL, with a trailing slash, strips the same prefix.
    const rootUrl = `file://${ROOT.replaceAll(' ', '%20')}/`;
    expect(toSpeedscope(cpu, { root: rootUrl }).shared.frames).toEqual(expected);
    // Without a root a frame keeps its whole path, still out of its name.
    expect(toSpeedscope(cpu).shared.frames[0]).toEqual({
      name: 'handle',
      file: `${ROOT}/packages/store/dist/core.js`,
      line: 42,
      col: 9,
    });
  });

  it('names a sample built without frames by its stack labels', () => {
    const labelled: CpuProfile = { samples: [{ t: 0, durationMs: 1, stack: ['main app.js:1'] }] };
    expect(toSpeedscope(labelled).shared.frames).toEqual([{ name: 'main app.js:1' }]);
  });

  it('leaves out the capturing harness: its frames, and the samples spent in it', () => {
    const harness = (frame: CpuFrame): boolean =>
      frame.url === at('harness.test.ts') || frame.url === 'node:inspector';
    const work = { name: 'work', url: at('work.js'), line: 2 };
    const file = toSpeedscope(
      {
        samples: [
          // The harness calling into the profiled code: the harness frame goes, the work stays.
          framed(0, 1, [{ name: 'run', url: at('harness.test.ts'), line: 5 }, work]),
          // The harness stopping the profiler, in native code under its call: the sample goes.
          framed(1, 2, [
            { name: 'fn', url: 'node:internal/util', line: 477 },
            { name: 'post', url: 'node:inspector', line: 115 },
            { name: 'dispatch' },
          ]),
          // Native code the profiled work calls stays with it.
          framed(3, 1, [work, { name: 'parse' }]),
        ],
      },
      { omitFrame: harness, root: ROOT }
    );
    expect(file.shared.frames).toEqual([
      { name: 'work', file: 'work.js', line: 2 },
      { name: 'parse' },
    ]);
    expect(file.profiles[0]).toMatchObject({
      samples: [[0], [0, 1]],
      weights: [1, 1],
      startValue: 0,
      endValue: 4,
    });
  });
});

describe('source-map resolution', () => {
  const FIXTURE = new URL('../test/fixtures/source-map/', import.meta.url);
  const SCRIPT = new URL('lib/sample.js', FIXTURE).href;
  // The loader a Node harness supplies: the map named by the script's `sourceMappingURL` comment.
  const loadCalls: string[] = [];
  const load = (scriptUrl: string): LoadedSourceMap | undefined => {
    loadCalls.push(scriptUrl);
    const script = readFileSync(fileURLToPath(scriptUrl), 'utf8');
    const ref = /\/\/# sourceMappingURL=(\S+)\s*$/.exec(script)?.[1];
    if (ref === undefined) return undefined;
    const url = new URL(ref, scriptUrl).href;
    return { map: JSON.parse(readFileSync(fileURLToPath(url), 'utf8')), url };
  };

  it('exports frames at their src/*.ts location where the script has a source map', () => {
    loadCalls.length = 0;
    // `outer` (line 1, col 17) and the arrow `inner` (line 4, col 22) of lib/sample.js, and a
    // script with no map (this test's module under test, outside the root).
    const unmapped = new URL('cpu.ts', import.meta.url).href;
    const frames: CpuFrame[] = [
      { name: 'outer', url: SCRIPT, line: 1, col: 17 },
      { name: 'inner', url: SCRIPT, line: 4, col: 22 },
      { name: 'cpuSplit', url: unmapped, line: 7 },
    ];
    const file = toSpeedscope(
      { samples: [framed(0, 1, frames)] },
      { resolveLocation: createSourceMapResolver(load), root: fileURLToPath(FIXTURE) }
    );
    expect(file.shared.frames).toEqual([
      { name: 'outer', file: 'src/sample.ts', line: 6, col: 17 },
      { name: 'inner', file: 'src/sample.ts', line: 10, col: 22 },
      { name: 'cpuSplit', file: fileURLToPath(unmapped), line: 7 },
    ]);
    // Each script's map is loaded once.
    expect(loadCalls).toEqual([SCRIPT, unmapped]);
  });

  it('resolves every position of the fixture as Node\u2019s own source-map reader does', () => {
    const resolve = createSourceMapResolver(load);
    const mapUrl = new URL('lib/sample.js.map', FIXTURE);
    const node = new SourceMap(JSON.parse(readFileSync(mapUrl, 'utf8')));
    const lines = readFileSync(fileURLToPath(SCRIPT), 'utf8').split('\n');
    let checked = 0;
    lines.forEach((text, line) => {
      // Node falls back to an earlier line before a line's first mapping; start at its first token.
      if (text.startsWith('//#') || text.trim() === '') return;
      for (let col = text.length - text.trimStart().length; col < text.length; col++) {
        const entry = node.findEntry(line, col);
        const expected =
          'originalSource' in entry
            ? {
                url: new URL(entry.originalSource, mapUrl).href,
                line: entry.originalLine + 1,
                col: entry.originalColumn + 1,
              }
            : undefined;
        expect(resolve({ url: SCRIPT, line: line + 1, col: col + 1 })).toEqual(expected);
        checked++;
      }
    });
    expect(checked).toBeGreaterThan(50);
  });

  it('resolves a location without a column to its line\u2019s first mapping, and nothing from a malformed map', () => {
    const source = new URL('src/sample.ts', FIXTURE).href;
    expect(createSourceMapResolver(load)({ url: SCRIPT, line: 2 })).toEqual({
      url: source,
      line: 7,
      col: 3,
    });
    const malformed = createSourceMapResolver(() => ({
      map: { mappings: 'AA!A', sources: ['a.ts'] },
      url: SCRIPT,
    }));
    expect(malformed({ url: SCRIPT, line: 1, col: 1 })).toBeUndefined();
  });
});

// The structural rules of a Speedscope file holding sampled profiles, from the published format:
// https://www.speedscope.app/file-format-schema.json (TypeScript source:
// https://github.com/jlfwong/speedscope/blob/main/src/lib/file-format-spec.ts). Returns every rule
// the parsed file breaks; empty means the file is well-formed.
const SPEEDSCOPE_UNITS = [
  'none',
  'nanoseconds',
  'microseconds',
  'milliseconds',
  'seconds',
  'bytes',
];
function speedscopeViolations(file: unknown): string[] {
  const out: string[] = [];
  const isObject = (v: unknown): v is Record<string, unknown> =>
    typeof v === 'object' && v !== null && !Array.isArray(v);
  const isNumber = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v);
  if (!isObject(file)) return ['file is not an object'];
  if (file['$schema'] !== 'https://www.speedscope.app/file-format-schema.json') {
    out.push('$schema is not the Speedscope schema URL');
  }
  const shared = file['shared'];
  const frames = isObject(shared) ? shared['frames'] : undefined;
  if (!Array.isArray(frames)) return [...out, 'shared.frames is not an array'];
  frames.forEach((frame, i) => {
    if (!isObject(frame) || typeof frame['name'] !== 'string') {
      out.push(`shared.frames[${i}] has no string name`);
    }
  });
  const profiles = file['profiles'];
  if (!Array.isArray(profiles)) return [...out, 'profiles is not an array'];
  profiles.forEach((profile, p) => {
    if (!isObject(profile)) {
      out.push(`profiles[${p}] is not an object`);
      return;
    }
    if (profile['type'] !== 'sampled') out.push(`profiles[${p}].type is not 'sampled'`);
    if (typeof profile['name'] !== 'string') out.push(`profiles[${p}].name is not a string`);
    if (!SPEEDSCOPE_UNITS.includes(profile['unit'] as string)) {
      out.push(`profiles[${p}].unit is not a Speedscope unit`);
    }
    const { endValue, startValue } = profile;
    if (!isNumber(startValue) || !isNumber(endValue) || startValue > endValue) {
      out.push(`profiles[${p}] startValue/endValue are not numbers in order`);
    }
    const { samples, weights } = profile;
    if (!Array.isArray(samples) || !Array.isArray(weights)) {
      out.push(`profiles[${p}] samples/weights are not arrays`);
      return;
    }
    if (samples.length !== weights.length) {
      out.push(`profiles[${p}] has ${samples.length} samples and ${weights.length} weights`);
    }
    weights.forEach((w, i) => {
      if (!isNumber(w) || w < 0) out.push(`profiles[${p}].weights[${i}] is not a weight`);
    });
    samples.forEach((stack, i) => {
      const inRange = (f: unknown) =>
        Number.isInteger(f) && (f as number) >= 0 && (f as number) < frames.length;
      if (!Array.isArray(stack) || !stack.every(inRange)) {
        out.push(`profiles[${p}].samples[${i}] names a frame index out of range`);
      }
    });
  });
  return out;
}

/** A real V8 profile of this thread burning CPU for `ms`, as wall-clock samples. */
async function recordBusyProfile(ms: number): Promise<CpuProfile> {
  const session = new Session();
  session.connect();
  await session.post('Profiler.enable');
  await session.post('Profiler.setSamplingInterval', { interval: 500 });
  await session.post('Profiler.start');
  burnCpu(ms);
  const { profile } = await session.post('Profiler.stop');
  session.disconnect();
  const wallStart =
    performance.timeOrigin +
    performance.now() -
    (Number(process.hrtime.bigint()) / 1e6 - profile.startTime / 1000);
  return fromV8CpuProfile(profile, wallStart);
}

describe('exported profile format', () => {
  it('a recorded profile exports as a Speedscope file that meets the format\u2019s structural rules', async () => {
    const recorded = await recordBusyProfile(30);

    // Serialized to the text a viewer is given, and parsed back as the viewer reads it.
    const text = JSON.stringify(toSpeedscope(recorded, { name: 'busy' }));
    const file: unknown = JSON.parse(text);

    expect(speedscopeViolations(file)).toEqual([]);
    const { profiles, shared } = file as SpeedscopeFile;
    expect(profiles[0]?.samples.length).toBeGreaterThan(0);
    // The frames are this file's functions (V8 may inline `burnCpu` into its caller).
    expect(shared.frames.some((f) => f.file?.includes('cpu.test'))).toBe(true);
  });

  it('the structural check rejects a file that breaks the rules', () => {
    const broken = {
      $schema: 'https://www.speedscope.app/file-format-schema.json',
      shared: { frames: [{ name: 'a' }] },
      profiles: [
        {
          type: 'sampled',
          name: 'x',
          unit: 'ms',
          startValue: 5,
          endValue: 1,
          samples: [[0, 1]],
          weights: [],
        },
      ],
    };
    expect(speedscopeViolations(broken)).toEqual([
      'profiles[0].unit is not a Speedscope unit',
      'profiles[0] startValue/endValue are not numbers in order',
      'profiles[0] has 1 samples and 0 weights',
      'profiles[0].samples[0] names a frame index out of range',
    ]);
  });

  it('a recorded profile exports as collapsed stacks, one `frame;frame <count>` line per stack', async () => {
    const lines = toCollapsedStacks(await recordBusyProfile(30)).split('\n');

    // flamegraph.pl's input (https://github.com/brendangregg/FlameGraph#2-fold-stacks): frames
    // joined by `;`, a space, then a positive integer count.
    expect(lines.length).toBeGreaterThan(0);
    for (const line of lines) expect(line).toMatch(/^[^;\n]+(;[^;\n]+)* [1-9]\d*$/);
  });
});
