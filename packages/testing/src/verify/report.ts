// The pure half of `statebloom-verify`: turns each tool's output into findings that name the fix,
// and formats the ladder's result. No I/O, so every rung's reading of its tool is unit-tested
// against captured output (report.test.ts); cli.ts owns the processes and files.

import type { Finding as SharedFinding } from './finding.js';

/** The rungs, in the order the ladder climbs them. */
export type RungName = 'typecheck' | 'template' | 'lint' | 'boot' | 'a11y' | 'browser';

/** `not-run`: an earlier rung failed. `skipped`: the rung's tool is not installed or not asked for. */
export type RungStatus = 'fail' | 'not-run' | 'pass' | 'skipped';

/** A finding of a rung, with the place that the text report prints. */
export interface Finding extends SharedFinding {
  /** `file:line`, a module, or a CSS selector; absent when the problem has no single place. */
  readonly location?: string;
}

export interface RungResult {
  readonly findings: readonly Finding[];
  /** For the accessibility areas this rung exercised: what is left to a person, or null for nothing. */
  readonly handChecks?: Partial<Readonly<Record<HandArea, HandCheck | null>>>;
  readonly name: RungName;
  /** Advice that does not fail the rung (lint warnings, console warnings without a code). */
  readonly notes: readonly string[];
  /** What this rung could not check, and how to get it checked. */
  readonly notExercised: readonly string[];
  /** The command that reproduces the rung on its own; empty when its tool is not installed. */
  readonly rerun: string;
  /** What `devSnapshot()` of `@statebloom/view/dev` returned in the booted page. */
  readonly snapshot?: unknown;
  readonly status: RungStatus;
}

/** Looks up a diagnostic code's one-sentence rewrite (`statebloom-help <code>`); `undefined` when
 * the lookup is unavailable or does not know the code. */
export type HelpLookup = (code: string) => string | undefined;

const SB_CODE = /\[(SB\d{3})\]/;

/** The fix for a coded diagnostic: its registered rewrite, then where the full entry is. */
export function fixForCode(code: string, lookup: HelpLookup): string {
  const rewrite = lookup(code);
  const details = `\`npx --no statebloom-help ${code}\` prints the details.`;
  return rewrite === undefined ? details : `${rewrite} ${details}`;
}

// --- typecheck: tsc --------------------------------------------------------------------------

const TSC_HINTS: Readonly<Record<string, string>> = {
  TS2305:
    'Import a name the module exports. For a StateBloom module, `npx --no statebloom-help <name>` says where the name is or what replaced it.',
  TS2304: 'Import or declare the name, or correct its spelling.',
  TS2307: 'Install the package, or correct the import path.',
  TS2322: 'Make the value and the declared type agree.',
  TS2339: 'Use a property the type declares, or add it to the type.',
  TS2345: 'Pass an argument of the parameter type, or widen the parameter.',
  TS2551: 'Use the property name the type declares (TypeScript suggests one above).',
  TS2552: 'Import or declare the name, or use the one TypeScript suggests.',
  TS2724:
    'Import the name TypeScript suggests. For a StateBloom module, `npx --no statebloom-help <name>` says where the name is or what replaced it.',
  TS6133: 'Remove the unused declaration, or use it.',
  TS7006: 'Give the parameter a type.',
};

/** Each `error TSnnnn` line of `tsc --pretty false` output. */
export function parseTscOutput(output: string): Finding[] {
  const findings: Finding[] = [];
  for (const line of output.split('\n')) {
    const located = /^(.+?)\((\d+),(\d+)\): error (TS\d+): (.*)$/.exec(line.trim());
    const bare = located === null ? /^error (TS\d+): (.*)$/.exec(line.trim()) : null;
    if (located !== null) {
      const [, file = '', row = '', column = '', code = '', message = ''] = located;
      findings.push({
        code,
        column: Number(column),
        file,
        line: Number(row),
        location: `${file}:${row}`,
        message: `${code}: ${message}`,
        fix: TSC_HINTS[code] ?? 'Correct the code at this location.',
      });
    } else if (bare !== null) {
      const [, code = '', message = ''] = bare;
      findings.push({
        code,
        message: `${code}: ${message}`,
        fix: TSC_HINTS[code] ?? 'Correct tsconfig.json or the file it names.',
      });
    }
  }
  return findings;
}

// --- template: statebloom-template-check -------------------------------------------------------

/** The findings of `statebloom-template-check --json`, each with the fix it names. Returns `undefined` when the
 * output is not its document (the check itself failed). */
export function parseTemplateJson(stdout: string): Finding[] | undefined {
  let document: { findings?: readonly SharedFinding[] };
  try {
    document = JSON.parse(stdout) as { findings?: readonly SharedFinding[] };
  } catch {
    return undefined;
  }
  return document.findings?.map((finding) => ({
    ...finding,
    location: `${finding.file}:${finding.line}`,
    message: `${finding.rule}: ${finding.message}`,
  }));
}

// --- lint: oxlint ------------------------------------------------------------------------------

/** `oxlint --format=unix` output (`file:line:col: message [Error/plugin(rule)]`): errors fail the
 * rung, warnings are notes. */
export function parseOxlintUnix(output: string): { errors: Finding[]; warnings: string[] } {
  const errors: Finding[] = [];
  const warnings: string[] = [];
  for (const line of output.split('\n')) {
    const match = /^(.+?):(\d+):(\d+): (.*) \[(Error|Warning)\/(.+)\]$/.exec(line.trim());
    if (match === null) continue;
    const [, file = '', row = '', column = '', message = '', severity = '', rule = ''] = match;
    if (severity === 'Warning') {
      warnings.push(`${file}:${row} ${message} (${rule})`);
      continue;
    }
    errors.push({
      column: Number(column),
      file,
      line: Number(row),
      rule,
      location: `${file}:${row}`,
      message: `${rule}: ${message}`,
      fix: `Change the line so ${rule} no longer reports it; \`npx --no oxlint .\` prints the rule's help.`,
    });
  }
  return { errors, warnings };
}

// --- lint: ast-grep (@statebloom/lint-preset) -------------------------------------------------

interface AstGrepMatch {
  readonly file?: string;
  readonly message?: string;
  readonly note?: string | null;
  readonly range?: { readonly start?: { readonly column?: number; readonly line?: number } };
  readonly ruleId?: string; // parse-once-exempt: the name of an ast-grep rule, printed only
  readonly severity?: string;
}

/** `ast-grep scan --json=compact` output: error-severity matches fail the rung, the rest are notes.
 * Returns `undefined` when the output is not the JSON array (the scan itself failed). */
export function parseAstGrepJson(
  stdout: string,
  lookup: HelpLookup
): { errors: Finding[]; warnings: string[] } | undefined {
  let matches: unknown;
  try {
    matches = JSON.parse(stdout.trim() === '' ? '[]' : stdout);
  } catch {
    return undefined;
  }
  if (!Array.isArray(matches)) return undefined;
  const errors: Finding[] = [];
  const warnings: string[] = [];
  for (const match of matches as AstGrepMatch[]) {
    const { column, line = 0 } = match.range?.start ?? {};
    const location = `${match.file ?? '?'}:${line + 1}`;
    const text = (match.message ?? match.ruleId ?? 'lint finding').replaceAll(/\s+/g, ' ').trim();
    // A rule with no SB code is named by its id, so the reader can find the rule that fired.
    const message =
      SB_CODE.test(text) || match.message === undefined || match.ruleId === undefined
        ? text
        : `[${match.ruleId}] ${text}`;
    if (match.severity === 'error') {
      const code = SB_CODE.exec(message)?.[1];
      const note = match.note ?? undefined;
      const base =
        code === undefined ? 'Rewrite the code as the message says.' : fixForCode(code, lookup);
      errors.push({
        ...(code === undefined ? {} : { code }),
        ...(column === undefined ? {} : { column: column + 1 }),
        ...(match.file === undefined ? {} : { file: match.file, line: line + 1 }),
        ...(match.ruleId === undefined ? {} : { rule: match.ruleId }),
        location,
        message,
        fix: note === undefined || note === '' ? base : `${base} ${note}`,
      });
    } else {
      warnings.push(`${location} ${message}`);
    }
  }
  return { errors, warnings };
}

// --- boot and a11y: what the page did while it loaded ----------------------------------------

export interface ConsoleEntry {
  readonly level: 'error' | 'warn';
  readonly text: string;
}

export interface AxeViolation {
  readonly help: string;
  readonly helpUrl: string;
  readonly id: string;
  readonly nodes: ReadonlyArray<{ readonly failureSummary?: string; readonly target: string }>;
}

/** What the boot harness (harness.ts) writes after loading index.html's scripts. */
export interface BootReport {
  /** False when axe-core could not be imported; the scan did not run. */
  readonly axe: boolean;
  readonly console: readonly ConsoleEntry[];
  /** True when axe could not judge colour contrast (happy-dom and jsdom have no layout). */
  readonly contrastUnchecked: boolean;
  readonly loadErrors: ReadonlyArray<{ readonly error: string; readonly src: string }>;
  readonly runtimeErrors: readonly string[];
  /** Scripts the harness did not load: inline ones, and those that are no file of the app. */
  readonly skippedScripts: readonly string[];
  /** Custom-element tags present in the DOM with no registered definition. */
  readonly unregistered: readonly string[];
  readonly violations: readonly AxeViolation[];
}

/** Warnings every development build of a dependency prints, which say nothing about the app. */
const IGNORED_WARNINGS = [/^Lit is in dev mode\b/];

function firstLine(text: string): string {
  return (text.split('\n')[0] ?? '').trim();
}

/** Console output while the app starts: a coded diagnostic (`[SB203] ...`) or a `console.error`
 * fails; any other warning is a note. Repeated messages share one listing with a count. */
export function consoleFindings(
  entries: readonly ConsoleEntry[],
  lookup: HelpLookup
): { findings: Finding[]; notes: string[] } {
  const counts = new Map<string, { count: number; entry: ConsoleEntry }>();
  for (const entry of entries) {
    const text = entry.text.trim();
    if (entry.level === 'warn' && IGNORED_WARNINGS.some((pattern) => pattern.test(text))) continue;
    const seen = counts.get(text);
    if (seen === undefined) counts.set(text, { count: 1, entry: { ...entry, text } });
    else seen.count += 1;
  }
  const findings: Finding[] = [];
  const notes: string[] = [];
  for (const { count, entry } of counts.values()) {
    const times = count > 1 ? ` (${count} times)` : '';
    const code = SB_CODE.exec(entry.text)?.[1];
    if (code !== undefined) {
      findings.push({
        code,
        message: `${firstLine(entry.text)}${times}`,
        fix: fixForCode(code, lookup),
      });
    } else if (entry.level === 'error') {
      findings.push({
        message: `console.error while the app started: ${firstLine(entry.text)}${times}`,
        fix: 'Find the code that logs this during startup and remove the cause.',
      });
    } else {
      notes.push(`console.warn: ${firstLine(entry.text)}${times}`);
    }
  }
  return { findings, notes };
}

/** The boot rung's findings: modules that threw while loading, uncaught errors, console
 * diagnostics, and elements in the page that nothing registered. */
export function bootFindings(
  report: BootReport,
  lookup: HelpLookup
): { findings: Finding[]; notes: string[]; notExercised: string[] } {
  const findings: Finding[] = report.loadErrors.map(({ src, error }) => ({
    file: src.replace(/^\//, '').replace(/\?.*$/, ''),
    location: src,
    message: `loading ${src} threw: ${firstLine(error)}`,
    fix: 'Fix the error this module throws while it loads; its stack is in the line above.',
  }));
  for (const error of report.runtimeErrors) {
    findings.push({
      message: `uncaught during startup: ${firstLine(error)}`,
      fix: 'Catch or remove the cause of this error; it escaped while the app started.',
    });
  }
  const fromConsole = consoleFindings(report.console, lookup);
  findings.push(...fromConsole.findings);
  const reported = report.console.map((entry) => entry.text).join('\n');
  for (const tag of report.unregistered) {
    if (reported.includes(`<${tag}>`) && reported.includes('[SB101]')) continue;
    findings.push({
      code: 'SB101',
      selector: tag,
      location: `<${tag}>`,
      message: `[SB101] <${tag}> is in the page, and no custom element is registered for it.`,
      fix: fixForCode('SB101', lookup),
    });
  }
  const notExercised = report.skippedScripts.map(
    (script) => `boot: ${script} was not loaded (only scripts in the app's own files are)`
  );
  return { findings, notes: fromConsole.notes, notExercised };
}

/** One finding per axe violation: the rule, where, and what axe says to resolve, keeping its "any
 * one of" and "all of" grouping. */
export function axeFindings(violations: readonly AxeViolation[]): Finding[] {
  return violations.map((violation) => {
    const groups: Array<{ label: string; steps: string[] }> = [];
    for (const raw of (violation.nodes[0]?.failureSummary ?? '').split('\n')) {
      const line = raw.trim();
      const header = /^Fix (any|all) of the following:$/.exec(line);
      if (header !== null) {
        groups.push({
          label: header[1] === 'any' ? 'Resolve any one of' : 'Resolve all of',
          steps: [],
        });
      } else if (line !== '') {
        if (groups.length === 0) groups.push({ label: 'Resolve', steps: [] });
        groups.at(-1)?.steps.push(line.replace(/\.$/, ''));
      }
    }
    const how =
      groups.length === 0
        ? `${violation.help}.`
        : groups.map((group) => `${group.label}: ${group.steps.join('; ')}.`).join(' ');
    const selector = violation.nodes.map((node) => node.target).join(', ');
    return {
      rule: violation.id,
      selector,
      location: selector,
      message: `axe ${violation.id}: ${violation.help}`,
      fix: `${how} See ${violation.helpUrl}`,
    };
  });
}

// --- the report --------------------------------------------------------------------------------

const STATUS_LABEL: Readonly<Record<RungStatus, string>> = {
  fail: 'FAIL',
  'not-run': '----',
  pass: 'pass',
  skipped: 'skip',
};

/** An accessibility check that no rung makes, and how a person makes it. */
export interface HandCheck {
  readonly area: string;
  readonly check: string;
}

export type HandArea = 'focus' | 'keyboard' | 'overlays' | 'routes' | 'wording';

/** Listed on every run but where a rung says what it left, so `ok` is never read as covering them. */
const UNEXERCISED_A11Y: Readonly<Record<HandArea, HandCheck>> = {
  keyboard: {
    area: 'keyboard operation beyond what your own tests drive',
    check:
      'use every control with Tab, Shift+Tab, Enter, Space, Escape and the arrow keys, and no mouse.',
  },
  focus: {
    area: 'focus order and visible focus',
    check:
      'Tab through the page; focus must show on every stop, follow the reading order and never get stuck.',
  },
  overlays: {
    area: 'dialogs, menus and other content that opens on interaction',
    check:
      'open each, check that focus moves in, Escape closes it and focus returns, and scan it while open.',
  },
  routes: {
    area: 'routes, views and states other than the one index.html boots into',
    check: 'visit each and scan it with an accessibility checker.',
  },
  wording: {
    area: 'whether alt text and accessible names say the right thing',
    check: 'compare each with what the image shows or the control does.',
  },
};

/**
 * What the browser rung leaves to a person. A walk shows that focus is visible and never stuck; it cannot tell
 * whether the order makes sense, nor press the keys that work inside a control. So the first area only shrinks.
 */
export function handChecksAfter(done: {
  /** The app has a route table, whose pages were visited. */
  readonly hasRoutes: boolean;
  /** Every overlay that a Tab stop of a visited page opens was opened and closed. */
  readonly overlays: boolean;
  /** Tab and Shift+Tab went through every visited page. */
  readonly walked: boolean;
}): NonNullable<RungResult['handChecks']> {
  return {
    ...(done.walked
      ? {
          focus: null,
          keyboard: {
            area: 'the keys inside each control, and whether the Tab order makes sense',
            check:
              'use every control with Space, Enter and the arrow keys, and no mouse; Tab must follow the reading order.',
          },
        }
      : {}),
    ...(done.overlays ? { overlays: null } : {}),
    ...(done.hasRoutes
      ? {
          routes: {
            area: 'views and states that the visited pages show only later, such as an empty, a loading or a failed one',
            check: 'bring each about and scan it with an accessibility checker.',
          },
        }
      : {}),
  };
}

/** What is left to a person after a run. */
function handChecksOf(results: readonly RungResult[]): HandCheck[] {
  const exercised: RungResult['handChecks'] = Object.assign(
    {},
    ...results.map(({ handChecks }) => handChecks)
  );
  return Object.entries(UNEXERCISED_A11Y).flatMap(([area, whole]) => {
    const left = exercised?.[area as HandArea];
    if (left === undefined) return [whole];
    return left === null ? [] : [left];
  });
}

/** The printed report: one line per rung, each finding with its fix under the failing rung, then
 * what was not exercised, then a one-line verdict. */
export function formatReport(results: readonly RungResult[]): string[] {
  const lines: string[] = ['statebloom-verify'];
  const failed = results.find((result) => result.status === 'fail');
  for (const result of results) {
    const detail =
      result.status === 'fail'
        ? `${result.findings.length} problem${result.findings.length === 1 ? '' : 's'}  (${result.rerun})`
        : result.status === 'not-run'
          ? `not run: stopped at ${failed?.name ?? 'an earlier rung'}`
          : result.rerun;
    lines.push(`  ${STATUS_LABEL[result.status]}  ${result.name.padEnd(9)}  ${detail}`.trimEnd());
    for (const finding of result.findings) {
      lines.push(
        `        ${finding.location === undefined ? '' : `${finding.location}  `}${finding.message}`
      );
      lines.push(`          Fix: ${finding.fix}`);
    }
    for (const note of result.notes) lines.push(`        note: ${note}`);
  }
  lines.push('', 'Not exercised:');
  for (const result of results) {
    for (const item of result.notExercised) lines.push(`  - ${item}`);
  }
  for (const { area, check } of handChecksOf(results))
    lines.push(`  - a11y: ${area}. By hand: ${check}`);
  lines.push(
    '',
    failed === undefined ? 'statebloom-verify: ok' : `statebloom-verify: failed at ${failed.name}`
  );
  return lines;
}

/** One rung in a {@link VerifyDocument}. */
export interface VerifyStep {
  readonly findings: readonly SharedFinding[];
  readonly name: RungName;
  readonly notes: readonly string[];
  readonly notExercised: readonly string[];
  /** Absent when the rung did not run or its tool is not installed. */
  readonly rerun?: string;
  readonly status: RungStatus;
}

/** What `statebloom-verify --json` prints. README.md, "JSON output", documents it. */
export interface VerifyDocument {
  /** The first rung that failed; absent when none did. */
  readonly failedAt?: RungName;
  readonly handChecks: readonly HandCheck[];
  readonly ok: boolean;
  /** What `devSnapshot()` of `@statebloom/view/dev` returned in the page of a browser run. */
  readonly snapshot?: unknown;
  readonly steps: readonly VerifyStep[];
  /** Changes when a field is removed or changes its meaning. */
  readonly version: 1;
}

/** The same results as {@link formatReport}, as data. */
export function toVerifyDocument(results: readonly RungResult[]): VerifyDocument {
  const failed = results.find((result) => result.status === 'fail');
  const snapshot = results.find((result) => result.snapshot !== undefined)?.snapshot;
  return {
    version: 1,
    ok: failed === undefined,
    ...(failed === undefined ? {} : { failedAt: failed.name }),
    steps: results.map(({ findings, name, notes, notExercised, rerun, status }) => ({
      name,
      status,
      ...(rerun === '' ? {} : { rerun }),
      findings: findings.map(({ location: _text, ...finding }) => finding),
      notes,
      notExercised,
    })),
    handChecks: handChecksOf(results),
    ...(snapshot === undefined ? {} : { snapshot }),
  };
}
