// The pure half of `statebloom-verify`: turns each tool's output into findings that name the fix,
// and formats the ladder's result. No I/O, so every rung's reading of its tool is unit-tested
// against captured output (report.test.ts); cli.ts owns the processes and files.

/** The rungs, in the order the ladder climbs them. */
export type RungName = 'typecheck' | 'template' | 'lint' | 'boot' | 'a11y' | 'browser';

/** `not-run`: an earlier rung failed. `skipped`: the rung's tool is not installed or not asked for. */
export type RungStatus = 'fail' | 'not-run' | 'pass' | 'skipped';

/** One problem a rung found, with the change that removes it. */
export interface Finding {
  readonly fix: string;
  /** `file:line`, a module, or a CSS selector; absent when the problem has no single place. */
  readonly location?: string;
  readonly message: string;
}

export interface RungResult {
  readonly findings: readonly Finding[];
  readonly name: RungName;
  /** Advice that does not fail the rung (lint warnings, console warnings without a code). */
  readonly notes: readonly string[];
  /** What this rung could not check, and how to get it checked. */
  readonly notExercised: readonly string[];
  /** The command that reproduces the rung on its own; empty when its tool is not installed. */
  readonly rerun: string;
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
  TS2304: 'Import or declare the name, or correct its spelling.',
  TS2307: 'Install the package, or correct the import path.',
  TS2322: 'Make the value and the declared type agree.',
  TS2339: 'Use a property the type declares, or add it to the type.',
  TS2345: 'Pass an argument of the parameter type, or widen the parameter.',
  TS2551: 'Use the property name the type declares (TypeScript suggests one above).',
  TS2552: 'Import or declare the name, or use the one TypeScript suggests.',
  TS6133: 'Remove the unused declaration, or use it.',
  TS7006: 'Give the parameter a type.',
};

/** Each `error TSnnnn` line of `tsc --pretty false` output. */
export function parseTscOutput(output: string): Finding[] {
  const findings: Finding[] = [];
  for (const line of output.split('\n')) {
    const located = /^(.+?)\((\d+),\d+\): error (TS\d+): (.*)$/.exec(line.trim());
    const bare = located === null ? /^error (TS\d+): (.*)$/.exec(line.trim()) : null;
    if (located !== null) {
      const [, file = '', row = '', code = '', message = ''] = located;
      findings.push({
        location: `${file}:${row}`,
        message: `${code}: ${message}`,
        fix: TSC_HINTS[code] ?? 'Correct the code at this location.',
      });
    } else if (bare !== null) {
      const [, code = '', message = ''] = bare;
      findings.push({
        message: `${code}: ${message}`,
        fix: TSC_HINTS[code] ?? 'Correct tsconfig.json or the file it names.',
      });
    }
  }
  return findings;
}

// --- template: statebloom-template-check -------------------------------------------------------

const TEMPLATE_HINTS: Readonly<Record<string, string>> = {
  'bare-signal-read': 'Write ${count()} instead of ${count}: call the signal to read its value.',
  'missing-import':
    'Import the module that registers this element in the file whose template renders it.',
  unchecked: 'Annotate the template function with the TemplateResult type of @statebloom/view.',
  'unknown-attribute':
    'Use an attribute the element declares, or bind a property instead with .name=${value}.',
  'unknown-event':
    'Listen for an event the element declares (check the spelling), or add an event of your own to ' +
    'HTMLElementEventMap.',
  'unknown-property':
    'Use a property the element declares, or declare it in its props or properties.',
  'unknown-tag':
    'Correct the tag name, or register the element with defineView({ tag }) at the top level of a ' +
    'module. Declare the tag of any other element on HTMLElementTagNameMap.',
  'wrong-type': 'Bind a value of the type the attribute, property or event accepts.',
};

/** Each `file(line,column): error rule: message` of `statebloom-template-check`, with the lines after it. */
export function parseTemplateOutput(output: string): Finding[] {
  const findings: { fix: string; location: string; message: string }[] = [];
  for (const line of output.split(/\r?\n/)) {
    const found = /^(.+?)\((\d+),\d+\): error ([a-z-]+): (.*)$/.exec(line);
    if (found !== null) {
      const [, file = '', row = '', rule = '', message = ''] = found;
      findings.push({
        location: `${file}:${row}`,
        message: `${rule}: ${message}`,
        fix: TEMPLATE_HINTS[rule] ?? 'Correct the template binding at this line.',
      });
    } else if (/^\s+\S/.test(line)) {
      const last = findings.at(-1);
      if (last !== undefined) last.message += `\n${line}`;
    }
  }
  return findings;
}

// --- lint: oxlint ------------------------------------------------------------------------------

/** `oxlint --format=unix` output (`file:line:col: message [Error/plugin(rule)]`): errors fail the
 * rung, warnings are notes. */
export function parseOxlintUnix(output: string): { errors: Finding[]; warnings: string[] } {
  const errors: Finding[] = [];
  const warnings: string[] = [];
  for (const line of output.split('\n')) {
    const match = /^(.+?):(\d+):\d+: (.*) \[(Error|Warning)\/(.+)\]$/.exec(line.trim());
    if (match === null) continue;
    const [, file = '', row = '', message = '', severity = '', rule = ''] = match;
    if (severity === 'Warning') {
      warnings.push(`${file}:${row} ${message} (${rule})`);
      continue;
    }
    errors.push({
      location: `${file}:${row}`,
      message: `${rule}: ${message}`,
      fix: `Change the line so ${rule} no longer reports it; \`npx --no oxlint .\` prints the rule's help.`,
    });
  }
  return { errors, warnings };
}

// --- lint: ast-grep (statebloom-lint-preset) -------------------------------------------------

interface AstGrepMatch {
  readonly file?: string;
  readonly message?: string;
  readonly note?: string | null;
  readonly range?: { readonly start?: { readonly line?: number } };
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
    const location = `${match.file ?? '?'}:${(match.range?.start?.line ?? 0) + 1}`;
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
      findings.push({ message: `${firstLine(entry.text)}${times}`, fix: fixForCode(code, lookup) });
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
    return {
      location: violation.nodes.map((node) => node.target).join(', '),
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

/** The accessibility checks no rung makes, each with the check to do by hand. Printed on every run,
 * so `ok` is never read as covering them. */
const UNEXERCISED_A11Y: readonly string[] = [
  'a11y: keyboard operation beyond what your own tests drive. By hand: use every control with Tab, Shift+Tab, Enter, Space, Escape and the arrow keys, and no mouse.',
  'a11y: focus order and visible focus. By hand: Tab through the page; focus must show on every stop, follow the reading order and never get stuck.',
  'a11y: dialogs, menus and other content that opens on interaction. By hand: open each, check that focus moves in, Escape closes it and focus returns, and scan it while open.',
  'a11y: routes, views and states other than the one index.html boots into. By hand: visit each and scan it with an accessibility checker.',
  'a11y: whether alt text and accessible names say the right thing. By hand: compare each with what the image shows or the control does.',
];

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
  for (const item of UNEXERCISED_A11Y) lines.push(`  - ${item}`);
  lines.push(
    '',
    failed === undefined ? 'statebloom-verify: ok' : `statebloom-verify: failed at ${failed.name}`
  );
  return lines;
}
