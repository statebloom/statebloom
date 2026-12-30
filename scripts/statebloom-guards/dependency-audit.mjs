#!/usr/bin/env node
// scripts/statebloom-guards/dependency-audit.mjs — no dependency has a known advisory at or above
// a severity (default `high`), unless the advisory is listed in an unexpired exception.
// The ledger, its format and its rules: scripts/statebloom-guards/dependency-audit-exceptions.tsv.
//
// Two projects are audited, each with its own package manager and lockfile:
//   workspace  `pnpm audit --json` in the repository root (pnpm-lock.yaml)
//   site       `npm audit --json` in site/ (site/package-lock.json, a separate npm project)
//
// Usage: node scripts/statebloom-guards/dependency-audit.mjs --project workspace|site
//          [--level info|low|moderate|high|critical] [--root <dir>] [--ledger <file>]
//          [--today YYYY-MM-DD] [--report <file>]
//   (pnpm run check:dependency-audit, pnpm run check:dependency-audit:site)
//   --project  which project to audit (required)
//   --level    lowest severity that fails (default: high)
//   --root     the repository root (default: this repository)
//   --ledger   the exception ledger (default: <root>/scripts/statebloom-guards/dependency-audit-exceptions.tsv)
//   --today    the date expiry is evaluated against (default: today, UTC)
//   --report   read this audit JSON instead of running the audit
// Exit: 0 clean; 1 an advisory at or above the level, or a bad or expired exception; 2 the audit
// could not run or returned no report (a registry failure fails the check rather than passing it).
// A missing ledger fails: it is indistinguishable from "no exceptions", which is what is being checked.

import { spawnSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { isEntryPoint } from '../lib/entry-point.mjs';
import { isRealDate } from './baseline-expiries.mjs';
import { parseOptions, rootFrom, runGuard, UsageError } from './lib.mjs';

const LEDGER = 'scripts/statebloom-guards/dependency-audit-exceptions.tsv';
export const SEVERITIES = ['info', 'low', 'moderate', 'high', 'critical'];
export const DEFAULT_LEVEL = 'high';
export const PROJECTS = ['workspace', 'site'];

const GHSA = /GHSA(?:-[2-9cfghjmpqrvwx]{4}){3}/;

/** The GHSA id in an advisory URL, if it has one. */
const ghsaFromUrl = (url) => (typeof url === 'string' ? GHSA.exec(url)?.[0] : undefined);

/**
 * The advisories in `pnpm audit --json` output.
 * @returns {{ id: string, name: string, severity: string, title: string, url: string }[]}
 */
export function advisoriesFromPnpm(report) {
  if (report === null || typeof report.advisories !== 'object' || report.advisories === null) {
    throw new Error('pnpm audit returned no `advisories` object');
  }
  return Object.values(report.advisories).map((a) => ({
    id: a.github_advisory_id ?? ghsaFromUrl(a.url) ?? String(a.id),
    name: a.module_name,
    severity: a.severity,
    title: a.title,
    url: a.url,
  }));
}

/**
 * The advisories in `npm audit --json` output (report version 2). A vulnerability's `via` lists
 * advisory objects and, for a package that is vulnerable only through another, that package's name.
 * @returns {{ id: string, name: string, severity: string, title: string, url: string }[]}
 */
export function advisoriesFromNpm(report) {
  if (
    report === null ||
    typeof report.vulnerabilities !== 'object' ||
    report.vulnerabilities === null
  ) {
    throw new Error('npm audit returned no `vulnerabilities` object');
  }
  const byId = new Map();
  for (const vulnerability of Object.values(report.vulnerabilities)) {
    for (const via of vulnerability.via) {
      if (typeof via !== 'object') continue;
      const id = ghsaFromUrl(via.url) ?? String(via.source);
      if (!byId.has(id)) {
        byId.set(id, {
          id,
          name: via.name,
          severity: via.severity,
          title: via.title,
          url: via.url,
        });
      }
    }
  }
  return [...byId.values()];
}

/**
 * Checks a ledger's text.
 * @returns {{ failures: string[], exceptions: { id: string, project: string, expiry: string, reason: string }[] }}
 */
export function parseExceptions(text, { ledger, today }) {
  const failures = [];
  const exceptions = [];
  text.split('\n').forEach((raw, i) => {
    const line = raw.replace(/\r$/, '');
    if (line === '' || line.startsWith('#')) return;
    const at = `${ledger}:${i + 1}`;
    const [id = '', project = '', expiry = '', ...rest] = line.split('\t');
    const reason = rest.join('\t');
    if (!id || !project || !expiry || !reason) {
      failures.push(
        `${at}: expected 4 tab-separated fields (advisory-id, project, expiry, reason).`
      );
      return;
    }
    if (!new RegExp(`^${GHSA.source}$`).test(id)) {
      failures.push(`${at}: '${id}' is not a GHSA advisory id.`);
      return;
    }
    if (!PROJECTS.includes(project)) {
      failures.push(`${at}: project '${project}' is not one of ${PROJECTS.join(', ')}.`);
      return;
    }
    if (!isRealDate(expiry)) {
      failures.push(`${at}: expiry '${expiry}' is not a real YYYY-MM-DD date.`);
      return;
    }
    if (exceptions.some((e) => e.id === id && e.project === project)) {
      failures.push(`${at}: '${id}' already has a row for ${project}.`);
      return;
    }
    // Zero-padded ISO dates compare correctly as strings.
    if (expiry < today) {
      failures.push(
        `${at}: the exception for ${id} (${project}) expired on ${expiry}. Remove the advisory ` +
          `by updating the dependency, or renew the row with a new date and a current reason.`
      );
      return;
    }
    exceptions.push({ id, project, expiry, reason });
  });
  return { failures, exceptions };
}

/**
 * Splits `advisories` into those at or above `level` that no exception covers (`failures`), and
 * those an exception covers (`excepted`).
 */
export function evaluate({ advisories, exceptions, project, level }) {
  const floor = SEVERITIES.indexOf(level);
  const failures = [];
  const excepted = [];
  for (const a of advisories) {
    const rank = SEVERITIES.indexOf(a.severity);
    // An unrecognised severity is never below the floor.
    if (rank >= 0 && rank < floor) continue;
    const exception = exceptions.find((e) => e.id === a.id && e.project === project);
    if (exception) excepted.push({ ...a, expiry: exception.expiry });
    else failures.push(a);
  }
  return { failures, excepted };
}

/** The audit report of `project`, run in `root`. Both tools exit non-zero when they find something. */
function runAudit(project, root) {
  const [command, args, cwd] =
    project === 'workspace'
      ? ['pnpm', ['audit', '--json'], root]
      : ['npm', ['audit', '--json'], join(root, 'site')];
  const result = spawnSync(command, args, { cwd, encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 });
  if (result.error) throw result.error;
  try {
    return JSON.parse(result.stdout);
  } catch {
    throw new Error(
      `${command} audit printed no JSON report (exit ${result.status}):\n${result.stdout}${result.stderr}`
    );
  }
}

function main(argv) {
  const options = parseOptions(argv, ['project', 'level', 'root', 'ledger', 'today', 'report']);
  const root = rootFrom(options);
  const project = options.project;
  if (!PROJECTS.includes(project)) {
    throw new UsageError(`--project must be one of ${PROJECTS.join(', ')}`);
  }
  const level = options.level ?? DEFAULT_LEVEL;
  if (!SEVERITIES.includes(level)) {
    throw new UsageError(`--level '${level}' is not one of ${SEVERITIES.join(', ')}`);
  }
  const today = options.today ?? new Date().toISOString().slice(0, 10);
  if (!isRealDate(today)) throw new UsageError(`--today '${today}' is not a YYYY-MM-DD date`);
  const ledger = options.ledger ? resolve(options.ledger) : join(root, LEDGER);
  if (!existsSync(ledger)) {
    console.log(`FAIL dependency-audit: ${ledger} not found; refusing to report green.`);
    return 1;
  }
  const parsed = parseExceptions(readFileSync(ledger, 'utf8'), {
    ledger: options.ledger ?? LEDGER,
    today,
  });
  if (parsed.failures.length > 0) {
    for (const f of parsed.failures) console.log(`FAIL ${f}`);
    return 1;
  }

  const report = options.report
    ? JSON.parse(readFileSync(resolve(options.report), 'utf8'))
    : runAudit(project, root);
  const advisories =
    project === 'workspace' ? advisoriesFromPnpm(report) : advisoriesFromNpm(report);
  const { failures, excepted } = evaluate({
    advisories,
    exceptions: parsed.exceptions,
    project,
    level,
  });

  for (const a of excepted) {
    console.log(`    excepted until ${a.expiry}: ${a.id} ${a.name} (${a.severity}): ${a.title}`);
  }
  if (failures.length > 0) {
    for (const a of failures) {
      console.log(`FAIL ${a.severity} ${a.name}: ${a.title} (${a.id}, ${a.url})`);
    }
    console.log(
      `FAIL dependency-audit: ${failures.length} ${project} advisor${failures.length === 1 ? 'y' : 'ies'} ` +
        `at ${level} or above. Update or override the dependency to a patched version; when none ` +
        `exists, add a row to ${LEDGER}.`
    );
    return 1;
  }
  console.log(
    `OK dependency-audit: no ${project} advisory at ${level} or above` +
      (excepted.length > 0 ? ` (${excepted.length} excepted).` : '.')
  );
  return 0;
}

if (isEntryPoint(import.meta.url))
  await runGuard('dependency-audit', () => main(process.argv.slice(2)));
