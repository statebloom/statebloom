// The conformance records: packages/ui/conformance/<section>.json, one per gallery section. This
// module reads, checks and writes them. It uses only Node, so the checker runs without an install.
//
// A record is `{ section, entries }`. An entry is one answer:
//   check       a WCAG criterion of criteria.mjs ('1.3.1'), a screen reader check ('sr-reading', see
//               scripts/screen-reader/scenarios.mjs) or 'check-gallery'
//   method      'automated', 'agent-review' (a coding agent read the source and probed the page) or
//               'human'
//   tool        { name, version } that produced it
//   browser     { name, version }
//   os          the operating system it ran on
//   platform    'Windows', 'macOS', 'iOS' or 'Android' (required for a screen reader check and for an
//               assistive technology of criteria.mjs; part of which question the entry answers)
//   device      the phone or tablet (required on iOS and Android, allowed nowhere else; part of the
//               question too)
//   date        YYYY-MM-DD
//   result      'pass', 'fail', 'not-applicable' or 'not-tested'
//   notes       what was observed, or why the check does not apply or was not made
//   issue       the open issue of a 'fail' (required there, and allowed nowhere else)
//   run         the CI run of an 'automated' entry (required there)
//   approval    { link, reason }: the owner's decision to release although this entry is a 'fail'
//               or leaves its question open as 'not-tested' (allowed nowhere else)
//   sourceHash  the state of the section's sources it was made against (source-files.mjs)
import { existsSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { CHECKS } from '../screen-reader/scenarios.mjs';
import {
  GALLERY_CHECK,
  PLATFORMS,
  READERS,
  REVIEW_CRITERIA,
  TECHNOLOGIES,
  TOUCH_PLATFORMS,
} from './criteria.mjs';

export const RECORDS_DIR = 'packages/ui/conformance';
export const SECTIONS_DIR = 'examples/gallery/src/sections';
export const METHODS = ['automated', 'agent-review', 'human'];
export const RESULTS = ['pass', 'fail', 'not-applicable', 'not-tested'];

const HASH = /^sha256-[0-9a-f]{64}$/;
const RUN = /^https:\/\/github\.com\/statebloom\/statebloom\/actions\/runs\/\d+$/;
const FIELDS = [
  'check',
  'method',
  'tool',
  'browser',
  'os',
  'platform',
  'device',
  'date',
  'result',
  'notes',
  'issue',
  'run',
  'approval',
  'sourceHash',
];

export const sectionIds = (root) =>
  readdirSync(join(root, SECTIONS_DIR))
    .filter((name) => name.endsWith('.ts') && !name.endsWith('.test.ts'))
    .map((name) => name.slice(0, -'.ts'.length))
    .toSorted();

export const recordPath = (root, section) => join(root, RECORDS_DIR, `${section}.json`);

const isObject = (value) => typeof value === 'object' && value !== null && !Array.isArray(value);
const isText = (value) => typeof value === 'string' && value.trim() !== '';
const isVersioned = (value) =>
  isObject(value) &&
  Object.keys(value).toSorted().join() === 'name,version' &&
  isText(value.name) &&
  isText(value.version);
const isApproval = (value) =>
  isObject(value) &&
  Object.keys(value).toSorted().join() === 'link,reason' &&
  isText(value.reason) &&
  /^https:\/\/\S+$/.test(value.link);
const isDate = (value) =>
  typeof value === 'string' &&
  /^\d{4}-\d{2}-\d{2}$/.test(value) &&
  !Number.isNaN(Date.parse(value)) &&
  new Date(value).toISOString().startsWith(value);

export const isScreenReaderCheck = (check) => Object.hasOwn(CHECKS, check);
const isCriterion = (check) => Object.hasOwn(REVIEW_CRITERIA, check);
const isKnownCheck = (check) =>
  isScreenReaderCheck(check) || isCriterion(check) || check === GALLERY_CHECK;

const platformsOf = (tool) =>
  TECHNOLOGIES.filter(({ tools }) => tools.includes(tool)).flatMap(({ platforms }) => platforms);

/** The technology of criteria.mjs that made the entry, if one did. */
export const technologyOf = ({ platform, tool }) =>
  TECHNOLOGIES.find(
    ({ platforms, tools }) => tools.includes(tool?.name) && platforms.includes(platform)
  );

/** Whether the entry is by one of `reader`'s tool, platform and browser. */
export const isBy =
  ({ browser, platform, tool }) =>
  (entry) =>
    entry.tool?.name === tool && entry.browser?.name === browser && entry.platform === platform;

/**
 * Whether a release waits for this question. One about a technology that is not required never does,
 * so long as it is not a failure.
 */
export const isRequired = (entry) =>
  isScreenReaderCheck(entry.check)
    ? READERS.some((reader) => isBy(reader)(entry))
    : platformsOf(entry.tool?.name).length === 0;

/**
 * The question an entry answers: its check. A screen reader check asks it of one reader on one platform
 * with one browser, and any check by an assistive technology of that technology on that platform.
 */
export const entryQuestion = ({ browser, check, device, platform, tool }) => {
  const heard = isScreenReaderCheck(check);
  if (!heard && platformsOf(tool?.name).length === 0) return `${check}`;
  const where = device === undefined ? platform : `${platform}, ${device}`;
  const by = `${check} by ${tool?.name} on ${where}`;
  return heard ? `${by} with ${browser?.name}` : by;
};

/** What identifies an entry: a new answer by the same method replaces the old one. */
export const entryKey = (entry) => `${entry.method} ${entryQuestion(entry)}`;

const CHECK_ORDER = [GALLERY_CHECK, ...Object.keys(CHECKS), ...Object.keys(REVIEW_CRITERIA)];

/** What is wrong with one entry, as messages. */
export function entryProblems(entry) {
  if (!isObject(entry)) return ['is not an object'];
  const problems = [];
  for (const field of Object.keys(entry)) {
    if (!FIELDS.includes(field)) problems.push(`has an unknown field "${field}"`);
  }
  if (!isKnownCheck(entry.check))
    problems.push(`has an unknown check ${JSON.stringify(entry.check)}`);
  if (!METHODS.includes(entry.method)) problems.push(`needs a method: ${METHODS.join(', ')}`);
  if (entry.method === 'automated' && isCriterion(entry.check)) {
    problems.push('is a criterion a script cannot judge: its method is agent-review or human');
  }
  if (entry.method === 'agent-review' && isScreenReaderCheck(entry.check)) {
    problems.push('is what a screen reader said: its method is automated or human');
  }
  if (!RESULTS.includes(entry.result)) problems.push(`needs a result: ${RESULTS.join(', ')}`);
  if (!isVersioned(entry.tool)) problems.push('needs a tool { name, version }');
  if (!isVersioned(entry.browser)) problems.push('needs a browser { name, version }');
  if (!isText(entry.os)) problems.push('needs an os');
  const platforms = platformsOf(entry.tool?.name);
  if (entry.platform === undefined) {
    if (isScreenReaderCheck(entry.check) || platforms.length > 0) {
      problems.push(`needs a platform: ${PLATFORMS.join(', ')}`);
    }
  } else if (!PLATFORMS.includes(entry.platform)) {
    problems.push(`has an unknown platform ${JSON.stringify(entry.platform)}`);
  } else if (platforms.length > 0 && !platforms.includes(entry.platform)) {
    problems.push(`has a platform ${entry.tool.name} is not on`);
  }
  if (TOUCH_PLATFORMS.includes(entry.platform)) {
    if (!isText(entry.device)) problems.push(`needs a device on ${entry.platform}`);
  } else if (entry.device !== undefined) {
    problems.push('has a device and is not on iOS or Android');
  }
  if (!isDate(entry.date)) problems.push('needs a date, YYYY-MM-DD');
  if (!isText(entry.notes))
    problems.push('needs notes: what was observed, or why it was not checked');
  if (typeof entry.sourceHash !== 'string' || !HASH.test(entry.sourceHash)) {
    problems.push('needs a sourceHash');
  }
  if (entry.result === 'fail' && !(Number.isInteger(entry.issue) && entry.issue > 0)) {
    problems.push('is a fail without an issue number');
  }
  if (entry.result !== 'fail' && entry.issue !== undefined) {
    problems.push(`has an issue but its result is ${JSON.stringify(entry.result)}`);
  }
  if (entry.method === 'automated' && !(typeof entry.run === 'string' && RUN.test(entry.run))) {
    problems.push('is automated and needs the URL of its CI run');
  }
  if (entry.run !== undefined && !(typeof entry.run === 'string' && RUN.test(entry.run))) {
    problems.push('has a run that is not the URL of a CI run');
  }
  if (entry.approval !== undefined && !['fail', 'not-tested'].includes(entry.result)) {
    problems.push(`has an approval but its result is ${JSON.stringify(entry.result)}`);
  } else if (entry.approval !== undefined && !isApproval(entry.approval)) {
    problems.push("needs an approval { link, reason }, the link to the owner's decision");
  }
  return problems;
}

/** What is wrong with a parsed record of `section`, malformed or missing entries, as messages. */
export function recordProblems(section, record) {
  if (!isObject(record) || !Array.isArray(record.entries)) return ['is not { section, entries }'];
  const problems = [];
  const extra = Object.keys(record).filter((field) => !['section', 'entries'].includes(field));
  if (extra.length > 0) problems.push(`has an unknown field "${extra[0]}"`);
  if (record.section !== section) {
    problems.push(`says it is about ${JSON.stringify(record.section)}`);
  }
  const seen = new Set();
  for (const [index, entry] of record.entries.entries()) {
    const label = `entry ${index} (${entry?.check ?? 'no check'}, ${entry?.method ?? 'no method'})`;
    for (const problem of entryProblems(entry)) problems.push(`${label} ${problem}`);
    if (!isObject(entry)) continue;
    const key = entryKey(entry);
    if (seen.has(key)) problems.push(`${label} answers a question another entry answers`);
    seen.add(key);
  }
  const has = (wanted) => record.entries.some((entry) => isObject(entry) && wanted(entry));
  if (!has((entry) => entry.check === GALLERY_CHECK))
    problems.push(`has no ${GALLERY_CHECK} entry`);
  for (const check of Object.keys(REVIEW_CRITERIA)) {
    if (!has((entry) => entry.check === check)) problems.push(`has no entry for ${check}`);
  }
  for (const check of Object.keys(CHECKS)) {
    for (const reader of READERS) {
      const answers = (entry) => entry.check === check && isBy(reader)(entry);
      if (!has(answers)) {
        problems.push(`has no ${check} entry for ${reader.tool} with ${reader.browser}`);
      }
    }
  }
  return problems;
}

/** The record of `section`, or null when there is no file. Throws on a file that is not JSON. */
export function readRecord(root, section) {
  const path = recordPath(root, section);
  return existsSync(path) ? JSON.parse(readFileSync(path, 'utf8')) : null;
}

/** Puts `entries` in the record of `section`, each in place of an older answer to its question. */
export function mergeEntries(root, section, entries) {
  const record = readRecord(root, section) ?? { section, entries: [] };
  const byKey = new Map(record.entries.map((entry) => [entryKey(entry), entry]));
  for (const entry of entries) byKey.set(entryKey(entry), entry);
  const order = (entry) =>
    CHECK_ORDER.indexOf(entry.check) * METHODS.length + METHODS.indexOf(entry.method);
  const merged = [...byKey.values()].toSorted(
    (a, b) => order(a) - order(b) || entryKey(a).localeCompare(entryKey(b), 'en')
  );
  const text = JSON.stringify({ section, entries: merged }, null, 2);
  writeFileSync(recordPath(root, section), `${text}\n`);
}
