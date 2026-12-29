// `statebloom-help <code|export>`: resolves a diagnostic code or an export name from files installed
// with the package, with no network. The diagnostic half reads `diagnostic-registry.ts`, the same
// module the dev checks print from, so it cannot drift from the messages. The export half reads
// `help-exports.json`, written by `site/scripts/gen-api-reference.mjs` from the same declarations as
// the API reference (one record per export of each package entry point and view subpath).
//
// Not exported from any package entry point; `bin/statebloom-help.mjs` is the one caller.

import { readFileSync } from 'node:fs';
import { DIAGNOSTICS, DIAGNOSTICS_PAGE_URL, findDiagnostic } from './diagnostic-registry.js';
import type { DiagnosticEntry } from './diagnostic-registry.js';

/** One export as recorded in `help-exports.json`. */
export interface ExportRecord {
  /** Link to the export's entry in the API reference. */
  readonly docs: string;
  /** Module specifier that imports it (`@statebloom/view/forms`). */
  readonly importPath: string;
  readonly kind: string;
  /** `core` for a name on the root entry of a package that is split into a core and advanced entries,
   * `advanced` for its other names; absent for a package without that split. */
  readonly level?: 'advanced' | 'core';
  readonly name: string;
  /** Declaration as printed in the API reference. */
  readonly signature: string;
  /** First paragraph of the doc comment; empty when there is none. */
  readonly summary: string;
}

/** Where the command writes. Injected so tests read the output without spawning a process. */
export interface HelpIo {
  err(line: string): void;
  out(line: string): void;
}

/** The kinds of export that only a type import can name. */
const TYPE_KINDS: ReadonlySet<string> = new Set(['interface', 'type']);

/** How many description matches a lookup by concept prints. */
const MAX_DESCRIBED = 5;

const USAGE = [
  'Usage: statebloom-help <code|export>',
  '       statebloom-help --list',
  '       statebloom-help --json <code|export>|--list',
  '',
  'Resolves a StateBloom diagnostic code (SB201) or the name of an export (signal) offline.',
  'A word that names no export (listbox) lists the exports whose description mentions it.',
  'With --json the answer is one JSON document on stdout. The exit status is the same.',
  `Diagnostics: ${DIAGNOSTICS_PAGE_URL}`,
];

/** A diagnostic in a {@link HelpDocument}. */
export type HelpDiagnostic = Pick<DiagnosticEntry, 'code' | 'name' | 'rewrite' | 'title' | 'url'>;

/** What `statebloom-help --json` prints. README.md, "JSON output of statebloom-help", documents it. */
export interface HelpDocument {
  readonly diagnostics: readonly HelpDiagnostic[];
  readonly exports: readonly ExportRecord[];
  /**
   * How the entries were found: by their `exact` name or code, in the `description` of an export, or as the
   * `list` of all codes. `none` when there is no entry.
   */
  readonly match: 'description' | 'exact' | 'list' | 'none';
  /** How many more exports mention the word, when not all are in `exports`. */
  readonly omitted?: number;
  /** Absent for `--list`. */
  readonly query?: string;
  /** Names of exports close to a query without a match. */
  readonly suggestions: readonly string[];
  /** Changes when a field is removed or changes its meaning. */
  readonly version: 1;
}

/** Loads `help-exports.json` next to the package root; `undefined` when absent (a source checkout
 * that has not run `gen:api`). */
export function loadExportIndex(
  indexUrl: URL = new URL('../help-exports.json', import.meta.url)
): readonly ExportRecord[] | undefined {
  let text: string;
  try {
    text = readFileSync(indexUrl, 'utf8');
  } catch {
    return undefined;
  }
  const parsed: { exports: readonly ExportRecord[] } = JSON.parse(text);
  return parsed.exports;
}

function printDiagnostic(entry: HelpDiagnostic, io: HelpIo): void {
  io.out(`${entry.code}  ${entry.title}`);
  io.out(`  Rewrite: ${entry.rewrite}`);
  io.out(`  Docs:    ${entry.url}`);
  io.out(`  Was:     ${entry.name}`);
}

function printExport(record: ExportRecord, io: HelpIo): void {
  io.out(`${record.name}  (${record.kind}, from ${record.importPath})`);
  if (record.summary !== '') io.out(`  ${record.summary}`);
  for (const line of record.signature.split('\n')) io.out(`    ${line}`);
  const keyword = TYPE_KINDS.has(record.kind) ? 'import type' : 'import';
  io.out(`  Import: ${keyword} { ${record.name} } from '${record.importPath}';`);
  // Whoever looks up a name has often just failed to import it from the root.
  if (record.level === 'advanced') {
    const root = record.importPath.split('/').slice(0, 2).join('/');
    io.out(`  Level: advanced. ${root} itself does not export it.`);
  } else if (record.level === 'core') io.out('  Level: core.');
  io.out(`  Docs: ${record.docs}`);
}

/** Levenshtein distance, case-insensitive. */
function editDistance(a: string, b: string): number {
  let previous = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i++) {
    const row = [i];
    for (let j = 1; j <= b.length; j++) {
      const cost = a[i - 1] === b[j - 1] ? 0 : 1;
      row.push(
        Math.min((previous[j] ?? 0) + 1, (row[j - 1] ?? 0) + 1, (previous[j - 1] ?? 0) + cost)
      );
    }
    previous = row;
  }
  return previous[b.length] ?? 0;
}

/** Up to five export names near `query`: names containing it first, then the closest by edit
 * distance (at most a third of the longer name), case-insensitive. */
function suggestions(query: string, exports: readonly ExportRecord[]): string[] {
  const needle = query.toLowerCase();
  const scored = new Map<string, number>();
  for (const { name } of exports) {
    const lower = name.toLowerCase();
    const distance = editDistance(needle, lower);
    const score = lower.includes(needle) ? 0 : distance;
    if (score > Math.max(needle.length, lower.length) / 3) continue;
    scored.set(name, Math.min(scored.get(name) ?? score, score));
  }
  return [...scored.entries()]
    .sort((x, y) => x[1] - y[1] || x[0].length - y[0].length || x[0].localeCompare(y[0]))
    .slice(0, 5)
    .map(([name]) => name);
}

function diagnosticFacts({ code, name, rewrite, title, url }: DiagnosticEntry): HelpDiagnostic {
  return { code, title, rewrite, url, name };
}

/** The answer to `query`, or to `--list` without one. */
function lookUp(query: string | undefined, index: readonly ExportRecord[]): HelpDocument {
  const nothing = { version: 1, diagnostics: [], exports: [], suggestions: [] } as const;
  if (query === undefined) {
    return { ...nothing, match: 'list', diagnostics: DIAGNOSTICS.map(diagnosticFacts) };
  }
  const diagnostic = findDiagnostic(query);
  if (diagnostic !== undefined) {
    return { ...nothing, query, match: 'exact', diagnostics: [diagnosticFacts(diagnostic)] };
  }
  const needle = query.toLowerCase();
  const exact = index.filter((record) => record.name === query);
  const exports =
    exact.length > 0 ? exact : index.filter((record) => record.name.toLowerCase() === needle);
  if (exports.length > 0) return { ...nothing, query, match: 'exact', exports };

  // No export has that name: look the word up in the exports' descriptions ("listbox", "keyboard").
  const described = index.filter((record) => record.summary.toLowerCase().includes(needle));
  if (described.length > 0) {
    const omitted = described.length - MAX_DESCRIBED;
    return {
      ...nothing,
      query,
      match: 'description',
      exports: described.slice(0, MAX_DESCRIBED),
      ...(omitted > 0 ? { omitted } : {}),
    };
  }
  return { ...nothing, query, match: 'none', suggestions: suggestions(query, index) };
}

function printAnswer(answer: HelpDocument, io: HelpIo): void {
  const { diagnostics, exports, match, omitted, query } = answer;
  if (match === 'list') {
    for (const entry of diagnostics) io.out(`${entry.code}  ${entry.title}`);
    return;
  }
  for (const entry of diagnostics) printDiagnostic(entry, io);
  if (match === 'description') {
    io.out(`No export is named "${query}". Exports whose description mentions it:`);
  }
  exports.forEach((record, index) => {
    if (index > 0 || match === 'description') io.out('');
    printExport(record, io);
  });
  if (omitted !== undefined) {
    io.out('');
    io.out(`(${omitted} more; search the installed API.md for "${query}".)`);
  }
}

/** Runs the command and returns its exit code: 0 found, 1 not found, 2 usage error. */
export function runHelp(
  argv: readonly string[],
  io: HelpIo,
  exports: readonly ExportRecord[] | undefined
): number {
  const json = argv.includes('--json');
  const [query, ...extra] = argv.filter((arg) => arg !== '--json');
  if (query === '--help' || query === '-h') {
    for (const line of USAGE) io.out(line);
    return 0;
  }
  if (query === undefined || query === '' || extra.length > 0) {
    for (const line of USAGE) io.err(line);
    return 2;
  }

  const answer = lookUp(query === '--list' ? undefined : query, exports ?? []);
  if (json) io.out(JSON.stringify(answer, null, 2));
  if (answer.match !== 'none') {
    if (!json) printAnswer(answer, io);
    return 0;
  }
  if (exports === undefined) {
    io.err(
      `statebloom-help: "${query}" is not a diagnostic code, and this install has no export index ` +
        '(help-exports.json). Run `statebloom-help --list` for the codes.'
    );
    return 1;
  }
  io.err(`statebloom-help: no diagnostic code or export named "${query}".`);
  if (answer.suggestions.length > 0) io.err(`Did you mean: ${answer.suggestions.join(', ')}?`);
  io.err('Run `statebloom-help --list` for every diagnostic code.');
  return 1;
}

/** The `bin` entry point: argv without the node and script paths. */
export function runHelpCli(argv: readonly string[]): number {
  return runHelp(
    argv,
    {
      err: (line) => {
        process.stderr.write(`${line}\n`);
      },
      out: (line) => {
        process.stdout.write(`${line}\n`);
      },
    },
    loadExportIndex()
  );
}
