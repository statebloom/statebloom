#!/usr/bin/env node
// scripts/disclosure/scan-forbidden.mjs — fail when a tracked text file holds something this public
// repository must not disclose: a local home or volume path, a personal email address, a link or
// reference to an issue or pull request in another repository, or a match for one of the
// maintainers' private rules.
//
// Usage: node scripts/disclosure/scan-forbidden.mjs [--public-only | --show-private] [--files <list>] [--allow <tsv>] [--allow-stale] <dir>
//   (pnpm run check:disclosure runs it with --public-only on the repository root)
//   --public-only  apply the built-in rules alone; without it FORBIDDEN_PATTERNS must be set
//   --show-private print a private rule's findings in full, for a maintainer's own terminal; refused
//                  in GitHub Actions, whose logs are public
//   --files        the files to scan, one per line or NUL-separated (`git ls-tree -r -z --name-only`);
//                  by default `git ls-files` when <dir> is a work tree, else a walk of <dir>
//   --allow        the allowlist (default: <dir>/scripts/disclosure/disclosure-exceptions.tsv; absent means empty).
//                  The pull request scan passes the base commit's file, so a pull request cannot
//                  accept its own finding.
//   --allow-stale  a row with no finding is reported but does not fail: the pull request scan
//                  judges the base's rows against the head, which may have removed the text
// Exit: 0 clean; 1 findings or a stale allowlist row; 2 bad usage or configuration.
//
// Output: one `path:line: [rule-id] text` line per finding of a built-in rule, the line trimmed to
// 140 characters. Where a private rule matches the same line the text is left out, and a path or an
// allowlist reason it matches is printed as `<withheld>`, unless --show-private is set. For the
// private rules it says at most that one matched, or that an allowlist row for a private or unknown
// one is stale: never the text, the place, the id, or how many findings or rules there are. A rule's
// pattern is never printed, and neither is the content of a malformed line.
//
// FORBIDDEN_PATTERNS holds one rule per line, `<id><TAB>/<regex>/<flags>`; blank lines and lines
// starting with `#` are ignored. A malformed line exits 2 naming its line number only. The rules
// live in the repository secret of that name, never in the repository. Binary files (a NUL byte in
// the first 8000 bytes, git's own test) are skipped.

import { readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { parseCliArgs } from '../lib/cli-args.mjs';
import { isEntryPoint } from '../lib/entry-point.mjs';
import { runGuard, UsageError } from '../statebloom-guards/lib.mjs';
import { applyAllowlist, listFiles, readAllowlist } from './lib.mjs';

const USAGE =
  'usage: scan-forbidden.mjs [--public-only | --show-private] [--files <list>] [--allow <tsv>] [--allow-stale] <dir> (exit 0 clean, 1 findings, 2 usage)';
export const ALLOW_FILE = 'scripts/disclosure/disclosure-exceptions.tsv';
const MAX_TEXT = 140;
const RULE_ID = /^[\w.-]+$/;

/** The built-in rules: [id, pattern]. Each pattern is tested against one line at a time. */
export const PUBLIC_RULES = [
  // A home or volume directory on a contributor's machine; `/home/me` is the documented stand-in,
  // at the end of a sentence too. A Windows path may have its backslashes doubled, as JSON does.
  [
    'local-path',
    /\/(?:Users|Volumes|home)\/(?!me(?![\w-]|\.\w))[\w.-]+|\b[A-Za-z]:\\{1,2}Users\\{1,2}(?!me(?![\w-]|\.\w))[\w.-]+/,
  ],
  // An address outside the reserved example domains (the `.example` top-level domain among them),
  // under any other alphabetic one but an image, style or source file extension (`icon@2x.png` is no
  // address). `git@host` is the SSH transport user, not a person, so it is left alone.
  [
    'email',
    /(?<![\w.+-])(?!git@)[\w.+-]+@(?!example\.(?:com|test|org)\b)[\w-]+(?:\.[\w-]+)*\.(?!(?:png|jpg|jpeg|gif|svg|webp|avif|css|scss|html|js|mjs|cjs|jsx|ts|mts|cts|tsx|json|example)\b)[a-z]{2,}\b/i,
  ],
  // An issue, pull request or discussion in any repository but this one, as a link or as `owner/repo#N`.
  [
    'foreign-issue',
    /\bgithub\.com\/(?!statebloom\/statebloom\/)[\w.-]+\/[\w.-]+\/(?:issues|pull|discussions)\/\d+|(?<![\w./@-])(?!statebloom\/statebloom#)[A-Za-z0-9][\w.-]*\/[\w.-]+#\d+\b/i,
  ],
].map(([id, pattern]) => ({ id: String(id), pattern: /** @type {RegExp} */ (pattern) }));

/** A configuration error: exit 2 with the message alone. */
class ConfigError extends UsageError {}

/**
 * Parses FORBIDDEN_PATTERNS. Throws a ConfigError naming the first malformed line's number, and
 * nothing of its content: a line that does not have the shape, a pattern that does not compile, an
 * id that repeats or names a built-in rule.
 * @param {string} text
 * @returns {{ id: string, pattern: RegExp }[]}
 */
export function parsePrivateRules(text) {
  const rules = [];
  const ids = new Set(PUBLIC_RULES.map((rule) => rule.id));
  const lines = text.split('\n');
  for (const [index, raw] of lines.entries()) {
    const line = raw.replace(/\r$/, '');
    if (line.trim() === '' || line.trimStart().startsWith('#')) continue;
    const malformed = new ConfigError(
      `FORBIDDEN_PATTERNS line ${index + 1} is malformed (expected <id><TAB>/<regex>/<flags>, a unique id of letters, digits, '.', '_' or '-')`
    );
    const match = /^([^\t]+)\t\/(.+)\/([a-z]*)$/.exec(line);
    if (!match || !RULE_ID.test(match[1]) || ids.has(match[1])) throw malformed;
    let pattern;
    try {
      // Every line is tested on its own, so a stateful `g` or `y` flag is dropped.
      pattern = new RegExp(match[2], match[3].replaceAll(/[gy]/g, ''));
    } catch {
      throw malformed;
    }
    ids.add(match[1]);
    rules.push({ id: match[1], pattern });
  }
  if (rules.length === 0) throw new ConfigError('FORBIDDEN_PATTERNS defines no rule');
  return rules;
}

const trimmed = (line) => {
  const text = line.trim();
  return text.length > MAX_TEXT ? `${text.slice(0, MAX_TEXT - 1)}…` : text;
};

/**
 * Every rule a text breaks, line by line.
 * @param {string} path
 * @param {string} text
 * @param {{ id: string, pattern: RegExp }[]} rules
 * @returns {{ path: string, line: number, key: string, text: string }[]}
 */
export function scanText(path, text, rules) {
  const findings = [];
  for (const [index, line] of text.split('\n').entries()) {
    for (const rule of rules) {
      if (rule.pattern.test(line)) {
        findings.push({ path, line: index + 1, key: rule.id, text: trimmed(line) });
      }
    }
  }
  return findings;
}

/** git's binary test: a NUL byte in the first 8000 bytes. */
const isBinary = (buffer) => buffer.subarray(0, 8000).includes(0);

/**
 * Scans `root`. Returns the exit status; findings go to stdout, everything else to stderr.
 * @param {string[]} argv
 * @param {NodeJS.ProcessEnv} env
 */
export function main(argv, env = process.env) {
  const { values, positionals } = parseCliArgs(
    {
      'public-only': { type: 'boolean' },
      'show-private': { type: 'boolean' },
      files: { type: 'string' },
      allow: { type: 'string' },
      'allow-stale': { type: 'boolean' },
    },
    { argv, allowPositionals: true, maxPositionals: 1, errorClass: UsageError }
  );
  if (positionals.length !== 1) throw new UsageError(USAGE);
  const root = resolve(positionals[0]);

  const publicOnly = values['public-only'] === true;
  const showPrivate = values['show-private'] === true;
  if (showPrivate && publicOnly) throw new UsageError(USAGE);
  if (showPrivate && env.GITHUB_ACTIONS) {
    throw new UsageError('--show-private is refused in GitHub Actions: its logs are public');
  }
  let rules = PUBLIC_RULES;
  if (!publicOnly) {
    // Without the `STATEBLOOM_` prefix of the other variables: the name matches the repository
    // secret's name, which the workflows pass through unchanged.
    const text = env.FORBIDDEN_PATTERNS ?? '';
    if (text.trim() === '') {
      throw new ConfigError(
        'FORBIDDEN_PATTERNS is not set; CI reads it from the repository secret. Run with --public-only to apply the built-in rules alone.'
      );
    }
    rules = [...PUBLIC_RULES, ...parsePrivateRules(text)];
  }

  const allow = readAllowlist(root, values.allow, ALLOW_FILE, 'rule id', RULE_ID);
  const builtIn = new Set(PUBLIC_RULES.map((rule) => rule.id));
  // With --public-only a row for a private rule cannot be judged either way. With the private rules
  // loaded every row is judged, so one whose id names no rule is stale.
  const judged = publicOnly ? allow.rows.filter((row) => builtIn.has(row.key)) : allow.rows;

  const files = listFiles(root, values.files);
  let scanned = 0;
  const findings = [];
  for (const path of files) {
    const buffer = readFileSync(join(root, path));
    if (isBinary(buffer)) continue;
    scanned += 1;
    findings.push(...scanText(path, buffer.toString('utf8'), rules));
  }
  if (scanned === 0) throw new UsageError(`no text file to scan under ${root}`);

  const { reported, stale: unmatched, accepted } = applyAllowlist(judged, findings);
  const shown = (key) => showPrivate || builtIn.has(key);
  // What a private rule matches is not printed beside a built-in finding either.
  const hidden = showPrivate ? [] : rules.filter((rule) => !builtIn.has(rule.id));
  const masked = (text) => (hidden.some((rule) => rule.pattern.test(text)) ? '<withheld>' : text);
  const privateLines = new Set(
    findings.filter((f) => !shown(f.key)).map((f) => `${f.path}:${f.line}`)
  );
  const shownReported = reported.filter((f) => shown(f.key));
  for (const f of shownReported) {
    const text = privateLines.has(`${f.path}:${f.line}`) ? '' : ` ${f.text}`;
    console.log(`${masked(f.path)}:${f.line}: [${f.key}]${text}`);
  }
  const staleFails = values['allow-stale'] !== true;
  const stale = staleFails ? unmatched : [];
  const shownStale = stale.filter((row) => shown(row.key));
  for (const row of unmatched) {
    if (!shown(row.key)) continue;
    const message = `${allow.name}:${row.line}: [stale-allow] ${masked(row.path)} [${row.key}] has no finding`;
    if (staleFails) console.log(`${message}; delete the row`);
    else console.error(`${message} in this tree (not an error with --allow-stale)`);
  }
  for (const { row, count } of accepted) {
    if (!shown(row.key)) continue;
    console.error(
      `allowed: ${masked(row.path)} [${row.key}] ${count} line(s): ${masked(row.reason)}`
    );
  }

  if (shownReported.length < reported.length) {
    console.log('A private rule matched. A maintainer can see where with --show-private, locally.');
  }
  if (shownStale.length < stale.length) {
    console.log(
      `${allow.name}: [stale-allow] a row for a private or unknown rule has no finding. A maintainer can see which with --show-private, locally.`
    );
  }

  const mode = publicOnly ? 'built-in rules only' : 'built-in and private rules';
  if (reported.length > 0 || stale.length > 0) {
    const scope = showPrivate || publicOnly ? '' : ' of the built-in rules';
    console.error(
      `scan-forbidden: ${shownReported.length} finding(s), ${shownStale.length} stale allowlist row(s)${scope} in ${scanned} files (${mode}). ` +
        `Remove the text, or add a row to ${ALLOW_FILE} (path, rule id, reason) when it is meant to be public.`
    );
    return 1;
  }
  console.error(`scan-forbidden: ${scanned} files clean (${mode})`);
  return 0;
}

if (isEntryPoint(import.meta.url)) {
  await runGuard('scan-forbidden', () => main(process.argv.slice(2)));
}
