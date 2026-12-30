// conformance-pages.mjs: the text of the conformance pages, from the records in
// packages/ui/conformance/ (scripts/conformance/evidence.mjs reads them):
//   - /conformance/, the index: what the records cover, how each result came about, one row per
//     component;
//   - /conformance/features/: the table of accessibility features and assistive technologies
//     (scripts/conformance/features.mjs);
//   - /conformance/report/, the accessibility conformance report of the last release, when there is one
//     (scripts/conformance/report.mjs);
//   - /conformance/<id>/, one page per gallery section: every check with its method, tool versions,
//     date and result, the known gaps with their issues, and what was not tested.
// scripts/gen-conformance-pages.mjs writes them. Pure: evidence and sections in, Markdown out. Every
// sentence about what was done is computed from the entries, so a new entry, a person's included,
// changes the pages without a change here. scripts/statebloom-guards/accessibility-claims.mjs holds the
// rendered text to the records, like the rest of the site.
import path from 'node:path';
import { GALLERY_CHECK, READERS, REVIEW_CRITERIA, STANDARD } from '../../../scripts/conformance/criteria.mjs';
import { isBy, isScreenReaderCheck, technologyOf } from '../../../scripts/conformance/records.mjs';
import { REPORT_DIR, REPORT_HTML, REPORT_SOURCE } from '../../../scripts/conformance/report.mjs';
import { CHECKS } from '../../../scripts/screen-reader/scenarios.mjs';
import { componentRoute } from './component-pages.mjs';
import { PUBLIC_REPO, publicSourceUrl } from './public-repo.mjs';

export const CONFORMANCE_ROUTE = '/conformance/';

/** The route of the table of features. No gallery section has this id. */
const FEATURES_ROUTE = `${CONFORMANCE_ROUTE}features/`;

/** The route of the page for section `id`. */
export const conformanceRoute = (id) => `${CONFORMANCE_ROUTE}${id}/`;

/** The files the generator writes under `src/pages/`, without the report, which exists once a release has one. */
export const conformancePageFiles = (sections) => [
  'conformance/index.md',
  'conformance/features.md',
  ...sections.map((section) => `conformance/${section.id}.md`),
];

const RESULT_NAMES = {
  fail: 'Fail',
  'not-applicable': 'Does not apply',
  'not-tested': 'Not tested',
  pass: 'Pass',
};

/** The methods in page order: the heading of their section and who judged. */
const METHODS = [
  {
    method: 'automated',
    title: 'Automated checks',
    who: 'A script drove the demo and compared the outcome.',
  },
  {
    method: 'agent-review',
    title: 'Agent review',
    who: 'A coding agent read the source, measured the demo in a browser and wrote the verdict.',
  },
  { method: 'human', title: 'Checked by a person', who: 'A person did it and wrote the verdict.' },
];

/** Short names of the screen reader checks; the page that uses them says what each one covers. */
const HEARING = {
  'sr-announcements': 'Announcements',
  'sr-operation': 'Operation',
  'sr-overlay': 'Overlays',
  'sr-reading': 'Reading',
};

const checkName = (check) => {
  if (check === GALLERY_CHECK) return 'Gallery check in three browser engines';
  return isScreenReaderCheck(check) ? HEARING[check] : `${check} ${REVIEW_CRITERIA[check]}`;
};

/** A table cell or list item: one line, with what Markdown or HTML would read as markup escaped. */
const inline = (text) =>
  text
    .replaceAll(/\s+/g, ' ')
    .replaceAll(/[\\`*_[\]|]/g, String.raw`\$&`)
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .trim();

const issueLink = (issue) => `[#${issue}](${PUBLIC_REPO}/issues/${issue})`;

const table = (headers, rows) => [
  `| ${headers.join(' | ')} |`,
  `| ${headers.map(() => '---').join(' | ')} |`,
  ...rows.map((row) => `| ${row.join(' | ')} |`),
  '',
];

const yaml = (value) => `'${value.replaceAll("'", "''")}'`;

const page = ({ body, description, source, title }) =>
  `${[
    '---',
    'layout: ../../layouts/MarkdownDocsLayout.astro',
    `title: ${yaml(title)}`,
    `description: ${yaml(description)}`,
    `source: ${yaml(source)}`,
    '---',
    '',
    `# ${title}`,
    '',
    ...body,
  ]
    .join('\n')
    .replaceAll(/\n{3,}/g, '\n\n')
    .trimEnd()}\n`;

const isHumanReading = ({ check, method }) => method === 'human' && isScreenReaderCheck(check);

const listOf = (names) => new Intl.ListFormat('en-US').format(names);

/** Which screen readers a script drove, then whether a person listened, for the sections of `evidence`. */
function hearingStatement(evidence) {
  const entries = evidence.flatMap((item) => item.entries);
  const driven = [
    ...new Set(
      entries
        .filter(({ check, method, result }) => method === 'automated' && isScreenReaderCheck(check) && result !== 'not-tested')
        .map(({ tool }) => tool.name)
    ),
  ];
  const scripts =
    driven.length === 0
      ? 'No screen reader result is recorded yet.'
      : `Scripts drove ${listOf(driven)} and compared what was spoken.`;
  const heard = evidence.filter((item) => item.entries.some(isHumanReading)).length;
  if (heard === 0) return `${scripts} No person has done the screen reader pass yet.`;
  return evidence.length === 1
    ? `${scripts} A person has listened to it with a screen reader.`
    : `${scripts} A person has listened to ${heard} of ${evidence.length} components with a screen reader.`;
}

// ── One component ────────────────────────────────────────────────────────────

/** The tools, the day and the CI run an entry was made with. */
const environmentOf = ({ browser, date, device, os, run, tool }) => {
  const on = device === undefined ? os : `${device}, ${os}`;
  const where = `${inline(tool.name)} ${inline(tool.version)}, ${inline(browser.name)} ${inline(browser.version)}, ${inline(on)}, ${date}`;
  return run === undefined ? where : `${where}, [CI run](${run})`;
};

/** `NVDA with Firefox`; a technology that is not required also names its platform. */
const pairOf = (entry) => {
  const { browser, platform, tool } = entry;
  const on = technologyOf(entry)?.required || platform === undefined ? '' : ` on ${inline(platform)}`;
  return `${inline(tool.name)}${on} with ${inline(browser.name)}`;
};

/** One row per verdict: the same one from several screen readers is one row that names them. */
function verdictRows(entries, single) {
  const verdicts = Map.groupBy(entries, ({ check, issue, notes, result, stale }) =>
    JSON.stringify([check, result, issue, notes, stale])
  );
  return [...verdicts.values()].map((same) => {
    const [{ check, issue, notes, result, stale }] = same;
    return [
      inline(checkName(check)),
      ...(single ? [] : [same.map(pairOf).join(', ')]),
      `${RESULT_NAMES[result]}${issue === undefined ? '' : ` ${issueLink(issue)}`}${stale ? ' (older code)' : ''}`,
      result === 'fail' ? 'See known gaps.' : inline(notes),
    ];
  });
}

/** The entries of one method: the tools they were made with, then the verdicts. */
function renderMethod({ title, who }, entries) {
  if (entries.length === 0) return [`## ${title}`, '', 'Nothing recorded.', ''];
  const out = [`## ${title}`, '', who, '', ...new Set(entries.map((entry) => `- ${environmentOf(entry)}`)), ''];
  const hearing = [...new Set(entries.map(({ check }) => check).filter(isScreenReaderCheck))];
  if (hearing.length > 0) {
    out.push('With a screen reader:', '', ...hearing.map((check) => `- ${HEARING[check]}: ${inline(CHECKS[check].title)}.`), '');
  }
  const single = new Set(entries.map(pairOf)).size === 1;
  const applying = entries.filter(({ result }) => result !== 'not-applicable');
  if (applying.length > 0) {
    const headers = ['Check', ...(single ? [] : ['With']), 'Result', 'What was observed'];
    out.push(...table(headers, verdictRows(applying, single)));
  }
  const rest = entries.filter(({ result }) => result === 'not-applicable');
  if (rest.length > 0) {
    out.push(`Does not apply: ${[...new Set(rest.map(({ check }) => inline(checkName(check))))].join('; ')}.`, '');
  }
  return out;
}

/** What nobody and nothing has answered yet, as list items: one per reason, with the checks it covers. */
function untested(entries) {
  const reasons = Map.groupBy(
    entries.filter(({ result }) => result === 'not-tested'),
    ({ notes }) => notes
  );
  const items = [...reasons].map(([notes, same]) => {
    const checks = new Set(same.map(({ check }) => inline(checkName(check))));
    return `- ${[...checks].join('; ')}: ${inline(notes)}`;
  });
  for (const reader of READERS) {
    const { browser, tool } = reader;
    const missing = Object.keys(CHECKS).filter(
      (check) => !entries.some((entry) => entry.check === check && isBy(reader)(entry))
    );
    if (missing.length > 0) {
      items.push(`- ${tool} with ${browser}: no result recorded for ${missing.length} of ${Object.keys(CHECKS).length} checks.`);
    }
  }
  if (!entries.some(isHumanReading)) items.push('- How it sounds to a person who uses a screen reader.');
  items.push('- Other screen readers, browsers and versions than those named on this page.');
  return items;
}

/** The page of one section: `section` from the gallery, `evidence` its item of `readEvidence`. */
export function conformancePage(section, evidence) {
  const { entries } = evidence;
  const gaps = entries.filter(({ result }) => result === 'fail');
  const stale = entries.filter((entry) => entry.stale).length;
  const body = [
    `The results for the [${section.title} demo](${componentRoute(section.id)}). A check with a number is a success criterion of WCAG 2.2. The page covers the component as the demo shows it, and says nothing about an application built with it. ${hearingStatement([evidence])}`,
    '',
  ];
  if (stale > 0) {
    body.push(
      `The code of this component changed after ${stale} of ${entries.length} results were recorded. They are marked "older code".`,
      ''
    );
  }
  body.push(
    '## Known gaps',
    '',
    ...(gaps.length === 0
      ? ['No recorded check failed.']
      : gaps.map((entry) => {
          const { check, issue, notes } = entry;
          const where = isScreenReaderCheck(check) ? `, ${pairOf(entry)}` : '';
          return `- ${inline(checkName(check))}${where}, ${issueLink(issue)}: ${inline(notes)}`;
        })),
    '',
    '## Not tested',
    '',
    ...untested(entries),
    '',
    ...METHODS.flatMap((method) =>
      renderMethod(
        method,
        entries.filter((entry) => entry.method === method.method && entry.result !== 'not-tested')
      )
    )
  );
  return page({
    body,
    description: `What was checked in the StateBloom ${section.title} component, by which method, with what result, and the known gaps.`,
    source: `packages/ui/conformance/${section.id}.json`,
    title: `Conformance of ${section.title}`,
  });
}

// ── The index ────────────────────────────────────────────────────────────────

/** `12 pass, 1 fail`, or `none`; what does not apply is not counted. */
function tally(entries) {
  const counts = [
    ['pass', 'pass'],
    ['fail', 'fail'],
    ['not-tested', 'not tested'],
  ].flatMap(([result, label]) => {
    const count = entries.filter((entry) => entry.result === result).length;
    return count === 0 ? [] : [`${count} ${label}`];
  });
  if (counts.length === 0) return 'none';
  return counts.join(', ') + (entries.some((entry) => entry.stale) ? ' (older code)' : '');
}

/** The page of the `features` section (features.mjs, with results at `/conformance/#components`). */
export const conformanceFeaturesPage = (features) =>
  page({
    body: [features],
    description:
      'One row for each accessibility feature and assistive technology: its state, the method, how often it is repeated, and the gaps.',
    source: 'packages/ui/conformance/README.md',
    title: 'Features and assistive technologies',
  });

/** The report rendered by OpenACR (`html`) as a page of the site, without what the site's layout has. */
export function conformanceReportPage(html, version) {
  const content = html
    .slice(html.indexOf('<main>') + '<main>'.length, html.lastIndexOf('</main>'))
    .replaceAll(/<a [^>]*class="header-anchor">[\s\S]*?<\/a>/g, '')
    .replace(/<h1>[\s\S]*?<\/h1>/, '')
    // A blank line would end the HTML block, and Markdown would read what follows.
    .replaceAll(/\n\s*\n/g, '\n')
    .trim();
  const files = [REPORT_HTML, REPORT_SOURCE].map(
    (file) => `[${path.basename(file)}](${publicSourceUrl(file)})`
  );
  return page({
    body: [`To attach the report to one of your own, take ${files.join(' or ')} from the repository.`, '', content],
    description: `The level of support of the StateBloom components ${version} for each success criterion of WCAG 2.2, levels A and AA, with the evidence and the known gaps.`,
    source: `${REPORT_DIR}/openacr.yaml`,
    title: 'Accessibility conformance report',
  });
}

/** The index page: one row per section. `reported` is the version the report is about, if there is one. */
export function conformanceIndex(sections, evidence, reported) {
  const byId = new Map(evidence.map((item) => [item.id, item]));
  const tools = [
    ...new Set(evidence.flatMap(({ entries }) => entries.map(({ tool }) => `${tool.name} ${tool.version}`))),
  ].toSorted();
  const rows = sections.map(({ id, title }) => {
    const { entries } = byId.get(id);
    const issues = [...new Set(entries.flatMap(({ issue }) => (issue === undefined ? [] : [issue])))];
    return [
      `[${title}](${conformanceRoute(id)})`,
      ...METHODS.map(({ method }) => tally(entries.filter((entry) => entry.method === method))),
      issues.length === 0 ? 'none' : issues.map(issueLink).join('<br>'),
    ];
  });
  return page({
    body: [
      `This page lists what was checked in each component StateBloom ships, against ${STANDARD}, and with a screen reader. ${hearingStatement(evidence)}`,
      '',
      'It covers the components as the [gallery](/components/) shows them. It says nothing about an application built with them: page structure, wording, your own components and how you combine ours are yours to check. [Testing accessibility](/accessibility-testing/) says how. It is not a claim of WCAG conformance.',
      '',
      ...(reported === undefined
        ? []
        : [
            `The [accessibility conformance report](${CONFORMANCE_ROUTE}report/) of version ${reported} has the level of support for each success criterion, in the format of a VPAT.`,
            '',
          ]),
      `[Features and assistive technologies](${FEATURES_ROUTE}) has one row for each, with its state, the method and the gaps.`,
      '',
      '## How a result came about',
      '',
      ...METHODS.map(({ title, who }) => `- **${title}:** ${who}`),
      '',
      `Tools: ${tools.map(inline).join('; ')}. Each component's page has the browser, operating system and date of every result.`,
      '',
      'A result marked "older code" was recorded before the last change to the component. No release is published while a review result, or a result of a required screen reader, is older code, or while a check has failed and the owner has not approved the failure.',
      '',
      '## Components',
      '',
      ...table(['Component', ...METHODS.map(({ title }) => title), 'Known gaps'], rows),
      '## Outside these records',
      '',
      'Success criteria that depend on the page, such as its title, its language and its landmarks, belong to the application and are not listed. Neither are the packages other than `@statebloom/ui` and `@statebloom/view`.',
    ],
    description:
      'What was checked in each StateBloom component, by a script, a coding agent or a person, with the results, the known gaps and what was not tested.',
    source: 'packages/ui/conformance/README.md',
    title: 'Conformance of the components',
  });
}
