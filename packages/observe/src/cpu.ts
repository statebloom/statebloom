// On-CPU attribution for critical-path steps, and flame-graph export of the samples.
//
// A sampling profiler records, every few milliseconds, the JS stack of one thread or that the
// thread was idle. `fromV8CpuProfile` (a Node `--cpu-prof` file or the inspector's
// `Profiler.stop` result) and `fromJsSelfProfile` (the browser JS Self-Profiling API) turn a
// profile into wall-clock samples; `cpuSplit` maps them by timestamp onto the run segments of a
// critical path, so each step reports how much of its `selfMs` the thread spent running.
//
// Platform limits:
// - JS cannot sample off-CPU time. A step's `offCpuMs` is its `selfMs` minus the sampled CPU time:
//   time its thread spent idle or running nothing JS saw, i.e. awaiting I/O, a worker, a timer, or
//   untraced work. It is an approximation, not a measured off-CPU profile.
// - A profile covers one thread. Steps of other threads (a worker's spans in a main-thread profile)
//   report `cpuMs: undefined`; pass the profile's `boundaries` so only its thread's steps use it.
// - Sampling resolution is the profiler interval (Node default 1 ms, browser at least 10 ms on most
//   platforms); a step shorter than a few intervals gets a coarse split.
// - The JS Self-Profiling API is Chromium-only and needs the document response header
//   `Document-Policy: js-profiling`. Longtask entries (`observeMainThread`) show main-thread busy
//   time without stacks on browsers that lack it.
// - CPU time attributed to a step is the thread's CPU while the step was on the path; on a thread
//   that runs several traces at once, another trace's work in that time counts as well.
// - A frame's location is where its function is defined in the script that ran. `toSpeedscope`
//   resolves it through source maps only when given `resolveLocation` (`createSourceMapResolver` with a
//   loader that reads or fetches the maps); this module does no I/O.

import type { CriticalPath, CriticalPathStep } from './critical-path.js';

/** One stack frame of a sample: a function and where it is defined. */
export interface CpuFrame {
  /** 1-based column of the function in `url`; absent when the profiler gave none. */
  readonly col?: number;
  /** 1-based line of the function in `url`; absent when the profiler gave none. */
  readonly line?: number;
  /** Function name; `'(anonymous)'` for an unnamed function. */
  readonly name: string;
  /** Script URL; absent for native code and profiler pseudo-frames (`(garbage collector)`). */
  readonly url?: string;
}

/** One profiler sample on the wall clock. */
export interface CpuSample {
  /** Time the sample stands for, in ms. */
  readonly durationMs: number;
  /** The frames of `stack` with their locations, same order; absent on samples built without
   * them, which export by their `stack` labels. */
  readonly frames?: ReadonlyArray<CpuFrame>;
  /** Frame labels (`name url:line`), outermost first; empty when the thread was idle. */
  readonly stack: ReadonlyArray<string>;
  /** Wall-clock ms (the clock of `TraceEvent.t`). */
  readonly t: number;
}

/** Samples of one thread. */
export interface CpuProfile {
  /** Boundary labels of the spans that run on this thread. Absent: the profile applies to every
   * step. */
  readonly boundaries?: ReadonlyArray<string>;
  /** Chronological. */
  readonly samples: ReadonlyArray<CpuSample>;
}

/** The V8 CPU profile shape (`.cpuprofile`, inspector `Profiler.Profile`): times in µs on V8's
 * monotonic clock. */
export interface V8CpuProfile {
  readonly endTime: number;
  readonly nodes: ReadonlyArray<{
    readonly callFrame: {
      /** 0-based; -1 or absent when unknown. */
      readonly columnNumber?: number;
      readonly functionName: string;
      /** 0-based; -1 when unknown. */
      readonly lineNumber: number;
      readonly url: string;
    };
    readonly children?: ReadonlyArray<number> | undefined;
    readonly id: number;
  }>;
  readonly samples?: ReadonlyArray<number> | undefined;
  readonly startTime: number;
  readonly timeDeltas?: ReadonlyArray<number> | undefined;
}

// V8 pseudo-frames: `(root)` heads every stack; `(idle)` is a thread with nothing to run.
const V8_ROOT = '(root)';
const V8_IDLE = '(idle)';

function frameName(functionName: string, url: string, line: number): string {
  const name = functionName === '' ? '(anonymous)' : functionName;
  return url === '' ? name : `${name} ${url}:${line + 1}`;
}

/** A frame from a profiler's 1-based `line`/`col` (absent or below 1 when unknown). */
function cpuFrame(functionName: string, url: string, line?: number, col?: number): CpuFrame {
  const name = functionName === '' ? '(anonymous)' : functionName;
  if (url === '') return { name };
  return {
    name,
    url,
    ...(line !== undefined && line >= 1 ? { line } : {}),
    ...(col !== undefined && col >= 1 ? { col } : {}),
  };
}

/**
 * Convert a V8 CPU profile to wall-clock samples. `wallStartMs` is the wall-clock time of the
 * profile's `startTime`. V8's profile clock is monotonic with no wall-clock origin; in Node it is
 * `process.hrtime`'s, in µs, so `wallStartMs = performance.timeOrigin + performance.now() -
 * (Number(process.hrtime.bigint()) / 1e6 - profile.startTime / 1000)`. Spans are mapped against
 * these times, so record them with the same sub-millisecond clock (`now: () =>
 * performance.timeOrigin + performance.now()`); the default `Date.now` rounds span starts to whole
 * milliseconds.
 */
export function fromV8CpuProfile(profile: V8CpuProfile, wallStartMs: number): CpuProfile {
  const byId = new Map(profile.nodes.map((node) => [node.id, node]));
  const parentOf = new Map<number, number>();
  for (const node of profile.nodes) {
    for (const child of node.children ?? []) parentOf.set(child, node.id);
  }
  type Stack = { readonly frames: ReadonlyArray<CpuFrame>; readonly stack: ReadonlyArray<string> };
  const idleStack: Stack = { frames: [], stack: [] };
  const stackCache = new Map<number, Stack>();
  const stackOf = (id: number): Stack => {
    const cached = stackCache.get(id);
    if (cached !== undefined) return cached;
    const labels: string[] = [];
    const frames: CpuFrame[] = [];
    let idle = false;
    for (let cur: number | undefined = id; cur !== undefined; cur = parentOf.get(cur)) {
      const frame = byId.get(cur)?.callFrame;
      if (frame === undefined || frame.functionName === V8_ROOT) continue;
      if (frame.functionName === V8_IDLE) idle = true;
      labels.push(frameName(frame.functionName, frame.url, frame.lineNumber));
      frames.push(
        cpuFrame(
          frame.functionName,
          frame.url,
          frame.lineNumber + 1,
          frame.columnNumber === undefined ? undefined : frame.columnNumber + 1
        )
      );
    }
    const stack = idle ? idleStack : { frames: frames.reverse(), stack: labels.reverse() };
    stackCache.set(id, stack);
    return stack;
  };

  const ids = profile.samples ?? [];
  const deltas = profile.timeDeltas ?? [];
  const samples: CpuSample[] = [];
  let at = profile.startTime;
  for (let i = 0; i < ids.length; i++) {
    at += deltas[i] ?? 0;
    const next = i + 1 < ids.length ? at + (deltas[i + 1] ?? 0) : profile.endTime;
    const { frames, stack } = stackOf(ids[i] ?? -1);
    samples.push({
      t: wallStartMs + (at - profile.startTime) / 1000,
      durationMs: Math.max(0, next - at) / 1000,
      stack,
      frames,
    });
  }
  return { samples };
}

/** The JS Self-Profiling API trace shape (`await profiler.stop()`): timestamps in ms on the
 * performance timeline. */
export interface JsSelfProfile {
  readonly frames: ReadonlyArray<{
    /** 1-based. */
    readonly column?: number;
    /** 1-based. */
    readonly line?: number;
    readonly name: string;
    readonly resourceId?: number;
  }>;
  readonly resources: ReadonlyArray<string>;
  readonly samples: ReadonlyArray<{ readonly stackId?: number; readonly timestamp: number }>;
  readonly stacks: ReadonlyArray<{ readonly frameId: number; readonly parentId?: number }>;
}

/**
 * Convert a JS Self-Profiling trace to wall-clock samples. `timeOrigin` is the profiled realm's
 * `performance.timeOrigin`; `intervalMs` is the profiler's `sampleInterval`, the time the last
 * sample stands for.
 */
export function fromJsSelfProfile(
  trace: JsSelfProfile,
  timeOrigin: number,
  intervalMs: number
): CpuProfile {
  const stackOf = (stackId: number | undefined): Pick<CpuSample, 'frames' | 'stack'> => {
    const labels: string[] = [];
    const frames: CpuFrame[] = [];
    for (let cur = stackId; cur !== undefined; cur = trace.stacks[cur]?.parentId) {
      const stack = trace.stacks[cur];
      if (stack === undefined) break;
      const frame = trace.frames[stack.frameId];
      if (frame === undefined) continue;
      const url = frame.resourceId === undefined ? '' : (trace.resources[frame.resourceId] ?? '');
      labels.push(frameName(frame.name, url, (frame.line ?? 1) - 1));
      frames.push(cpuFrame(frame.name, url, frame.line, frame.column));
    }
    return { frames: frames.reverse(), stack: labels.reverse() };
  };
  const samples = trace.samples.map((sample, i): CpuSample => {
    const next = trace.samples[i + 1]?.timestamp ?? sample.timestamp + intervalMs;
    return {
      t: timeOrigin + sample.timestamp,
      durationMs: Math.max(0, next - sample.timestamp),
      ...stackOf(sample.stackId),
    };
  });
  return { samples };
}

/** CPU vs. non-CPU split of one critical-path step. */
export interface StepCpuSplit {
  /** Sampled CPU time within the step's on-path run time, capped at `selfMs`; `undefined` when the
   * profile does not cover the step (another thread, or outside the profiled interval). */
  readonly cpuMs: number | undefined;
  /** Off-CPU by known cause: the step's queue wait, labelled `'blocked-by-longtask'` for the wait
   * steps `observeMainThread` adds and `'queued'` otherwise. */
  readonly offCpuCause: 'blocked-by-longtask' | 'queued' | undefined;
  /** `selfMs - cpuMs`: idle, awaiting I/O, a worker or a timer, or running untraced work. An
   * approximation; `undefined` with `cpuMs`. */
  readonly offCpuMs: number | undefined;
  readonly step: CriticalPathStep;
}

function covers(profile: CpuProfile, step: CriticalPathStep): boolean {
  if (profile.boundaries !== undefined && !profile.boundaries.includes(step.event.boundary)) {
    return false;
  }
  const first = profile.samples[0];
  const last = profile.samples.at(-1);
  if (first === undefined || last === undefined) return false;
  const runFrom = step.runSegments[0]?.[0] ?? step.event.t;
  const runTo = step.runSegments.at(-1)?.[1] ?? step.event.t;
  return first.t <= runFrom && last.t + last.durationMs >= runTo;
}

/**
 * Split every step of `path` into CPU and non-CPU time using `profile`: a non-idle sample whose
 * timestamp falls in one of the step's `runSegments` counts its `durationMs` as CPU.
 */
export function cpuSplit(path: CriticalPath, profile: CpuProfile): ReadonlyArray<StepCpuSplit> {
  return path.steps.map((step) => {
    const offCpuCause =
      step.queuedMs <= 0
        ? undefined
        : step.event.op === 'blocked:longtask'
          ? 'blocked-by-longtask'
          : 'queued';
    if (!covers(profile, step)) {
      return { step, cpuMs: undefined, offCpuMs: undefined, offCpuCause };
    }
    let cpu = 0;
    for (const sample of profile.samples) {
      if (sample.stack.length === 0) continue;
      if (step.runSegments.some(([from, to]) => sample.t >= from && sample.t < to)) {
        cpu += sample.durationMs;
      }
    }
    const cpuMs = Math.min(step.selfMs, cpu);
    return { step, cpuMs, offCpuMs: step.selfMs - cpuMs, offCpuCause };
  });
}

/** Optional window for {@link toSpeedscope}/{@link toCollapsedStacks}, wall-clock ms. */
export interface ProfileWindow {
  from?: number;
  /** Profile name shown by the viewer. Default `'StateBloom on-CPU'`. */
  name?: string;
  to?: number;
}

function onCpu(profile: CpuProfile, window: ProfileWindow): ReadonlyArray<CpuSample> {
  const from = window.from ?? -Infinity;
  const to = window.to ?? Infinity;
  return profile.samples.filter((s) => s.stack.length > 0 && s.t >= from && s.t < to);
}

/** A position in a script; `line` and `col` are 1-based. */
export interface SourceLocation {
  readonly col?: number;
  readonly line: number;
  readonly url: string;
}

/** Maps a location in a script that ran to its original source; `undefined` keeps it as is. */
export type ResolveLocation = (location: SourceLocation) => SourceLocation | undefined;

/** Options of {@link toSpeedscope}. */
export interface SpeedscopeOptions extends ProfileWindow {
  /** Frames to leave out, e.g. those of the harness that captured the profile; called with each
   * frame as profiled. A matching frame is removed from its stack, and a sample is dropped when
   * its time was spent in left-out code: its innermost frame with a `url` (native code counts as
   * its caller's), or its innermost frame when none has one, matches. */
  omitFrame?: (frame: CpuFrame) => boolean;
  /** Maps each frame's location to its source, e.g. a {@link createSourceMapResolver}. */
  resolveLocation?: ResolveLocation;
  /** Prefix removed from each frame's `file`, such as the repository root: a path or a URL. A
   * `file:` URL, in a frame or here, is read as its path. */
  root?: string;
}

/** A frame of a Speedscope file: the function name, and where it is defined. */
export interface SpeedscopeFrame {
  /** 1-based. */
  readonly col?: number;
  /** Script path relative to `root`, or URL. */
  readonly file?: string;
  /** 1-based. */
  readonly line?: number;
  readonly name: string;
}

/** Speedscope file format (https://www.speedscope.app/file-format-schema.json), sampled profile. */
export interface SpeedscopeFile {
  readonly $schema: 'https://www.speedscope.app/file-format-schema.json';
  readonly exporter: string;
  readonly profiles: ReadonlyArray<{
    readonly endValue: number;
    readonly name: string;
    readonly samples: ReadonlyArray<ReadonlyArray<number>>;
    readonly startValue: number;
    readonly type: 'sampled';
    readonly unit: 'milliseconds';
    readonly weights: ReadonlyArray<number>;
  }>;
  readonly shared: { readonly frames: ReadonlyArray<SpeedscopeFrame> };
}

const FILE_URL = 'file://';

function pathOf(url: string): string {
  return url.startsWith(FILE_URL) ? decodeURIComponent(new URL(url).pathname) : url;
}

/**
 * The on-CPU samples of `profile` (optionally within a window) as a Speedscope file; serialize
 * with `JSON.stringify` and open it at speedscope.app. Weights are each sample's `durationMs`.
 * Each frame is named by its function and carries its `file`, `line` and `col` (a sample built
 * without `frames` names its frames by their `stack` labels).
 */
export function toSpeedscope(profile: CpuProfile, options: SpeedscopeOptions = {}): SpeedscopeFile {
  const { omitFrame, resolveLocation } = options;
  const root =
    options.root === undefined ? undefined : `${pathOf(options.root).replace(/\/+$/, '')}/`;
  const fileOf = (url: string): string => {
    const path = pathOf(url);
    return root !== undefined && path.startsWith(root) ? path.slice(root.length) : path;
  };
  const toFrame = (frame: CpuFrame): SpeedscopeFrame => {
    const { col, line, name, url } = frame;
    if (url === undefined) return { name };
    const at =
      (line === undefined
        ? undefined
        : resolveLocation?.({ url, line, ...(col === undefined ? {} : { col }) })) ?? frame;
    return {
      name,
      file: fileOf(at.url ?? url),
      ...(at.line === undefined ? {} : { line: at.line }),
      ...(at.col === undefined ? {} : { col: at.col }),
    };
  };

  const frames: SpeedscopeFrame[] = [];
  const frameIndex = new Map<string, number>();
  const indexOf = (frame: CpuFrame): number => {
    const key = `${frame.name}\0${frame.url ?? ''}\0${frame.line ?? ''}\0${frame.col ?? ''}`;
    let index = frameIndex.get(key);
    if (index === undefined) {
      index = frames.length;
      frames.push(toFrame(frame));
      frameIndex.set(key, index);
    }
    return index;
  };
  const stacks: number[][] = [];
  const weights: number[] = [];
  let startValue = 0;
  let endValue = 0;
  for (const sample of onCpu(profile, options)) {
    let stack = sample.frames ?? sample.stack.map((name): CpuFrame => ({ name }));
    if (omitFrame !== undefined) {
      const owner = stack.findLast((frame) => frame.url !== undefined) ?? stack.at(-1);
      if (owner !== undefined && omitFrame(owner)) continue;
      stack = stack.filter((frame) => !omitFrame(frame));
    }
    if (stacks.length === 0) startValue = sample.t;
    endValue = sample.t + sample.durationMs;
    stacks.push(stack.map(indexOf));
    weights.push(sample.durationMs);
  }
  return {
    $schema: 'https://www.speedscope.app/file-format-schema.json',
    exporter: '@statebloom/observe',
    shared: { frames },
    profiles: [
      {
        type: 'sampled',
        name: options.name ?? 'StateBloom on-CPU',
        unit: 'milliseconds',
        startValue,
        endValue,
        samples: stacks,
        weights,
      },
    ],
  };
}

/** The fields of a source map (ECMA-426) that {@link createSourceMapResolver} reads. An index map
 * (`sections`) is not supported and resolves nothing. */
export interface SourceMapV3 {
  readonly mappings: string;
  readonly sourceRoot?: string;
  readonly sources: ReadonlyArray<string | null>;
}

/** A source map and the URL its `sources` are relative to: the map file's own URL, or the
 * script's URL for an inline (`data:`) map. */
export interface LoadedSourceMap {
  readonly map: SourceMapV3;
  readonly url: string;
}

// One mapped position of a generated line: [generated column, source index, source line, source
// column], 0-based; source index -1 for a segment that maps to no source.
type Segment = readonly [number, number, number, number];

const BASE64 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';
const BASE64_VALUE = new Map([...BASE64].map((char, value) => [char.charCodeAt(0), value]));
const COMMA = 44;
const SEMICOLON = 59;

/** The segments of each generated line of a source map's `mappings` (Base64 VLQ), or `undefined`
 * when it is malformed. */
function decodeMappings(mappings: string): Segment[][] | undefined {
  const lines: Segment[][] = [];
  let line: Segment[] = [];
  const fields: number[] = [];
  let column = 0;
  let source = 0;
  let sourceLine = 0;
  let sourceColumn = 0;
  let value = 0;
  let shift = 0;
  for (let i = 0; i <= mappings.length; i++) {
    const code = i < mappings.length ? mappings.charCodeAt(i) : SEMICOLON;
    if (code === COMMA || code === SEMICOLON) {
      if (shift !== 0) return undefined;
      if (fields.length > 0) {
        column += fields[0] ?? 0;
        if (fields.length >= 4) {
          source += fields[1] ?? 0;
          sourceLine += fields[2] ?? 0;
          sourceColumn += fields[3] ?? 0;
          line.push([column, source, sourceLine, sourceColumn]);
        } else {
          line.push([column, -1, 0, 0]);
        }
        fields.length = 0;
      }
      if (code === SEMICOLON) {
        lines.push(line);
        line = [];
        column = 0;
      }
      continue;
    }
    const digit = BASE64_VALUE.get(code);
    if (digit === undefined) return undefined;
    value += (digit & 31) * 2 ** shift;
    if ((digit & 32) !== 0) {
      shift += 5;
    } else {
      fields.push(value % 2 === 1 ? -(value - 1) / 2 : value / 2);
      value = 0;
      shift = 0;
    }
  }
  return lines;
}

/**
 * A {@link ResolveLocation} that maps a script location to its original source through the
 * script's source map. `load(scriptUrl)` returns the map, or `undefined` when the script has
 * none; it is called once per script, and reading or fetching the map is the caller's. A location
 * resolves to the mapping at or before its column on its line (the line's first mapping when it
 * has no column), and stays as it is when the map has no mapping there.
 */
export function createSourceMapResolver(
  load: (scriptUrl: string) => LoadedSourceMap | undefined
): ResolveLocation {
  type Decoded = { readonly lines: Segment[][]; readonly sources: ReadonlyArray<string | null> };
  const cache = new Map<string, Decoded | undefined>();
  const decoded = (scriptUrl: string): Decoded | undefined => {
    if (cache.has(scriptUrl)) return cache.get(scriptUrl);
    const loaded = load(scriptUrl);
    const lines = loaded === undefined ? undefined : decodeMappings(loaded.map.mappings);
    let result: Decoded | undefined;
    if (loaded !== undefined && lines !== undefined) {
      const root = loaded.map.sourceRoot ?? '';
      const prefix = root === '' || root.endsWith('/') ? root : `${root}/`;
      const sources = loaded.map.sources.map((source) =>
        source === null ? null : new URL(prefix + source, loaded.url).href
      );
      result = { lines, sources };
    }
    cache.set(scriptUrl, result);
    return result;
  };
  return (location) => {
    const map = decoded(location.url);
    const segments = map?.lines[location.line - 1];
    if (map === undefined || segments === undefined) return undefined;
    const col = location.col;
    let best: Segment | undefined;
    for (const segment of segments) {
      if (col === undefined) {
        if (segment[1] >= 0 && (best === undefined || segment[0] < best[0])) best = segment;
      } else if (segment[0] < col && (best === undefined || segment[0] >= best[0])) {
        best = segment;
      }
    }
    const url = best === undefined ? undefined : map.sources[best[1]];
    if (best === undefined || url === undefined || url === null) return undefined;
    return { url, line: best[2] + 1, col: best[3] + 1 };
  };
}

/** The on-CPU samples of `profile` as collapsed stacks (`frame;frame;frame <µs>` per line, the
 * input of flamegraph.pl and speedscope), merged by stack. Values are each stack's total in whole
 * microseconds (rounded to nearest), so sub-millisecond samples keep their shares; a stack under
 * 0.5 µs rounds to 0 and is omitted. A `;` in a frame name becomes `,`. */
export function toCollapsedStacks(profile: CpuProfile, window: ProfileWindow = {}): string {
  const totals = new Map<string, number>();
  for (const sample of onCpu(profile, window)) {
    const key = sample.stack.map((frame) => frame.replaceAll(';', ',')).join(';');
    totals.set(key, (totals.get(key) ?? 0) + sample.durationMs);
  }
  const lines: string[] = [];
  for (const [stack, ms] of totals) {
    const us = Math.round(ms * 1000);
    if (us > 0) lines.push(`${stack} ${us}`);
  }
  return lines.join('\n');
}
