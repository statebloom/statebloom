// The accessibility conformance report of a release: one level of support per level A and AA criterion of
// WCAG 2.2, computed from the conformance records. The source is OpenACR YAML in the VPAT 2.5 edition for
// WCAG 2.2; scripts/gen-conformance-report.mjs writes it, validates it and renders it to HTML.
//
// A level is computed over the gallery sections, one outcome each:
//   - an entry of the criterion that says `fail` is a gap, current or not and approved or not;
//   - otherwise a current `pass` holds, and only current `not-applicable` entries leave the section out;
//   - a section without a current result has no outcome. The report is not generated then, because the
//     template allows "Not Evaluated" for level AAA alone.
// The definitions of the terms in the template decide the rest: "Partially Supports" when some of the
// sections the criterion applies to have a gap, "Does Not Support" when more than half have.
//
// It uses only Node, so the publish job, which installs nothing, can hold the report to the records.
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { PUBLIC_REPO } from '../../site/scripts/lib/public-repo.mjs';
import { SITE_URL } from '../../site/scripts/lib/site-url.mjs';
import {
  APPLICATION_CRITERIA,
  GALLERY_CHECK,
  GALLERY_CRITERIA,
  REVIEW_CRITERIA,
  TECHNOLOGIES,
} from './criteria.mjs';
import { openEntries } from './evidence.mjs';
import { isScreenReaderCheck } from './records.mjs';
import { SESSIONS_DIR } from './sessions.mjs';

export const REPORT_DIR = 'packages/ui/conformance/report';
export const REPORT_SOURCE = `${REPORT_DIR}/openacr.yaml`;
export const REPORT_HTML = `${REPORT_DIR}/openacr.html`;
export const REPORT_COMMAND = 'pnpm run conformance:report';

/** The edition of the template, a catalog of OpenACR. */
export const CATALOG = '2.5-edition-wcag-2.2-en';

const LEVEL_AA = new Set(
  (
    '1.2.4 1.2.5 1.3.4 1.3.5 1.4.3 1.4.4 1.4.5 1.4.10 1.4.11 1.4.12 1.4.13 2.4.5 2.4.6 2.4.7 2.4.11 ' +
    '2.5.7 2.5.8 3.1.2 3.2.3 3.2.4 3.3.3 3.3.4 3.3.8 4.1.3'
  ).split(' ')
);

const METHOD_NAMES = {
  automated: 'a script',
  'agent-review': 'the review of a coding agent',
  human: 'a person',
};

const listOf = (names) => new Intl.ListFormat('en-US').format(names);
const resultsLink = (id) => `[${id}](${SITE_URL}/conformance/${id}/)`;
const issueLink = (issue) => `[#${issue}](${PUBLIC_REPO}/issues/${issue})`;

/** `1.2.1-1.2.5` as its five criteria; a single criterion as itself. */
function criteriaIn(range) {
  const [first, last = first] = range.split('-');
  const at = first.lastIndexOf('.') + 1;
  const from = Number(first.slice(at));
  const count = Number(last.slice(at)) - from + 1;
  return Array.from({ length: count }, (_, index) => `${first.slice(0, at)}${from + index}`);
}

/** The level and the remarks of one criterion, and what is missing for them. */
function judge({ check, name, num }, evidence) {
  const missing = [];
  const gaps = [];
  const holds = [];
  for (const { entries, id } of evidence) {
    const asked = entries.filter((entry) => entry.check === check);
    const failed = asked.filter(({ result }) => result === 'fail');
    const current = asked.filter(({ result, stale }) => !stale && result !== 'not-tested');
    if (current.length === 0) missing.push(id);
    if (failed.length > 0) gaps.push({ id, issues: failed.map(({ issue }) => issue) });
    const passed = current.filter(({ result }) => result === 'pass');
    if (failed.length === 0 && passed.length > 0) {
      holds.push(...new Set(passed.map(({ method }) => method)));
    }
  }
  if (missing.length > 0 || evidence.length === 0) {
    const named = `${missing.slice(0, 3).join(', ')}${missing.length > 3 ? ', …' : ''}`;
    return {
      problem: `${num} ${name}: no current ${check === GALLERY_CHECK ? `${GALLERY_CHECK} ` : ''}result for ${missing.length} of ${evidence.length} components (${named})`,
    };
  }
  const outside = evidence.filter(
    ({ entries, id }) =>
      !gaps.some((gap) => gap.id === id) &&
      !entries.some((entry) => entry.check === check && !entry.stale && entry.result === 'pass')
  ).length;
  const applies = evidence.length - outside;
  if (applies === 0) {
    return {
      level: 'not-applicable',
      notes: `Applies to none of the ${evidence.length} components.`,
    };
  }
  const notes = [`Met by ${applies - gaps.length} of the ${applies} components it applies to.`];
  const judged = Object.entries(METHOD_NAMES).flatMap(([method, who]) => {
    const count = holds.filter((by) => by === method).length;
    return count === 0 ? [] : [`${who} (${count})`];
  });
  if (judged.length > 0) notes.push(`Evidence: ${listOf(judged)}.`);
  if (gaps.length === 0) return { level: 'supports', notes: notes.join(' ') };
  const named = gaps.map(
    ({ id, issues }) => `${resultsLink(id)} (${[...new Set(issues)].map(issueLink).join(', ')})`
  );
  notes.push(`Known gaps: ${named.join('; ')}.`);
  return {
    level: gaps.length * 2 > applies ? 'does-not-support' : 'partially-supports',
    notes: notes.join(' '),
  };
}

/** Every level A and AA criterion with its level and remarks, or what its evidence lacks. */
function judgeAll(evidence) {
  const reviewed = Object.entries(REVIEW_CRITERIA).map(([num, name]) => ({
    num,
    ...judge({ check: num, name, num }, evidence),
  }));
  const measured = Object.entries(GALLERY_CRITERIA).map(([num, name]) => ({
    num,
    ...judge({ check: GALLERY_CHECK, name, num }, evidence),
  }));
  const outside = Object.entries(APPLICATION_CRITERIA).flatMap(([range, reason]) =>
    criteriaIn(range).map((num) => ({
      level: 'not-applicable',
      notes: `Not a matter of the components. ${reason}`,
      num,
    }))
  );
  return [...reviewed, ...measured, ...outside].toSorted((a, b) =>
    a.num.localeCompare(b.num, 'en', { numeric: true })
  );
}

/** How many recorded sessions were with a person who used a screen reader. */
function screenReaderSessions(root) {
  const dir = join(root, SESSIONS_DIR);
  if (!existsSync(dir)) return 0;
  const readers = TECHNOLOGIES.filter(({ screenReader }) => screenReader).flatMap(
    ({ tools }) => tools
  );
  return readdirSync(dir)
    .filter((name) => name.endsWith('.json'))
    .map((name) => JSON.parse(readFileSync(join(dir, name), 'utf8')))
    .filter(({ technology }) => technology.some(({ name }) => readers.includes(name))).length;
}

/**
 * The screen reader checks that failed, and the required ones the owner let a release go on without. They
 * belong to no single criterion.
 */
function heardGaps(evidence) {
  const items = evidence.flatMap(({ entries, id }) => {
    const heard = entries.filter(({ check }) => isScreenReaderCheck(check));
    return [...heard.filter(({ result }) => result === 'fail'), ...openEntries(heard)].map(
      ({ browser, issue, tool }) =>
        `- ${resultsLink(id)}: ${tool.name} with ${browser.name}, ${issue === undefined ? 'no result' : issueLink(issue)}`
    );
  });
  return items.length === 0
    ? []
    : ['Known gaps in what a screen reader says:', '', ...new Set(items), ''];
}

function methodsUsed(evidence) {
  const entries = evidence.flatMap((item) => item.entries);
  const by = (method) => entries.some((entry) => entry.method === method);
  const readers = new Set(
    entries
      .filter(
        ({ check, method, result }) =>
          method === 'automated' && isScreenReaderCheck(check) && result !== 'not-tested'
      )
      .map(({ tool }) => tool.name)
  );
  return [
    '- A script drove the gallery in Chromium, Firefox and WebKit, with axe-core and measurements of its own.',
    ...(readers.size === 0
      ? []
      : [`- Scripts drove ${listOf([...readers])} and compared what was spoken.`]),
    ...(by('agent-review')
      ? [
          '- A coding agent read the source of each component, measured it in a browser and wrote the verdict.',
        ]
      : []),
    ...(entries.some(({ method, result }) => method === 'human' && result !== 'not-tested')
      ? ['- A person answered some of the questions. The remarks say for how many components.']
      : []),
  ].join('\n');
}

/**
 * The report on `evidence` (evidence.mjs) as the data of an OpenACR file, with `email` as the contact,
 * or the `problems` that keep it from being generated, one per criterion or incomplete record.
 */
export function buildReport(root, evidence, email) {
  const criteria = judgeAll(evidence);
  const problems = [
    ...evidence.flatMap(({ id, problems: found }) =>
      found.length === 0 ? [] : [`the record of ${id} is not complete: ${found[0]}`]
    ),
    ...criteria.flatMap((item) => ('problem' in item ? [item.problem] : [])),
  ];
  if (problems.length > 0) return { problems };

  const [ui, view] = ['ui', 'view'].map(
    (name) => JSON.parse(readFileSync(join(root, 'packages', name, 'package.json'), 'utf8')).version
  );
  const date = evidence
    .flatMap(({ entries }) => entries.map((entry) => entry.date))
    .toSorted()
    .at(-1);
  const contact = { company_name: 'StateBloom', email, website: SITE_URL };
  const chapter = (wanted) => ({
    criteria: criteria
      .filter(({ num }) => LEVEL_AA.has(num) === wanted)
      .map(({ level, notes, num }) => ({
        num,
        components: [{ name: 'web', adherence: { level, notes } }],
      })),
  });
  const sessions = screenReaderSessions(root);
  const report = {
    title: 'StateBloom components',
    product: {
      name: 'StateBloom components',
      version: ui,
      description: `The components of @statebloom/ui ${ui} and @statebloom/view ${view}, as their gallery shows them.`,
    },
    author: contact,
    vendor: contact,
    report_date: date,
    last_modified_date: date,
    notes: [
      'This report covers the components. It says nothing about an application built with them.',
      '',
      sessions === 0
        ? 'No person who uses a screen reader has reviewed the components.'
        : `Recorded sessions with people who use a screen reader: ${sessions}.`,
      '',
      ...heardGaps(evidence),
      `Every level is computed from the [results of each component](${SITE_URL}/conformance/#components), which name the method, the tools and the date. Criterion 4.1.1 Parsing is left out, because version 2.2 of the guidelines removed it. Level AAA was not evaluated.`,
    ].join('\n'),
    evaluation_methods_used: methodsUsed(evidence),
    license: 'Apache-2.0',
    repository: PUBLIC_REPO,
    feedback: `${PUBLIC_REPO}/issues`,
    catalog: CATALOG,
    chapters: {
      success_criteria_level_a: chapter(false),
      success_criteria_level_aa: chapter(true),
    },
  };
  return { problems, report };
}

/** `value` as block YAML. A JSON string is a double-quoted YAML scalar. */
function yamlLines(value, indent) {
  return Object.entries(value).flatMap(([key, item]) => {
    if (Array.isArray(item)) {
      const items = item.flatMap((each) => {
        const [first, ...rest] = yamlLines(each, `${indent}    `);
        return [`${indent}  - ${first.trimStart()}`, ...rest];
      });
      return [`${indent}${key}:`, ...items];
    }
    if (typeof item === 'object') return [`${indent}${key}:`, ...yamlLines(item, `${indent}  `)];
    return [`${indent}${key}: ${JSON.stringify(item)}`];
  });
}

export const reportSource = (report) =>
  `${[`# Generated by \`${REPORT_COMMAND}\` from packages/ui/conformance/. Do not edit.`, ...yamlLines(report, '')].join('\n')}\n`;

/** The committed report: its text, the contact and the version it names. Null when there is none. */
export function readReport(root) {
  const path = join(root, REPORT_SOURCE);
  if (!existsSync(path)) return null;
  const text = readFileSync(path, 'utf8');
  const field = (name) => new RegExp(`^  ${name}: "(.*)"$`, 'm').exec(text)?.[1];
  return { email: field('email'), text, version: field('version') };
}

/** What keeps the committed report from being the one of this release; empty when nothing does. */
export function reportFindings(root, evidence) {
  const committed = readReport(root);
  if (committed === null) return [`there is no ${REPORT_SOURCE}; ${REPORT_COMMAND} writes it`];
  if (committed.email === undefined) return [`${REPORT_SOURCE} names no contact address`];
  const { problems, report } = buildReport(root, evidence, committed.email);
  if (problems.length > 0) return problems.map((problem) => `${REPORT_SOURCE}: ${problem}`);
  return reportSource(report) === committed.text
    ? []
    : [`${REPORT_SOURCE} is not what the records say now; run ${REPORT_COMMAND}`];
}
