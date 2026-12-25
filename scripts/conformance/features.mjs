// The table of accessibility features in the root README and on the docs site's /conformance/ page,
// by the features people use. Each row names the evidence it rests on; its status is computed from
// that evidence and never written here.
//   - `readers` and `criteria` are questions every gallery section's record answers;
//   - `gallery` names checks of scripts/check-gallery.mjs, whose result each record holds in its
//     `check-gallery` entry;
//   - `tests` are unit tests, as `[file, words of a test name]`;
//   - `gap` says what no check covers, so the row is at most "partly tested";
//   - `related` are reviews that bear on a feature nothing tests;
//   - `notApplicable` is a row of APPLICATION_CRITERIA, held to what the sources ship.
// A row that names a check which no longer exists throws.
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { PUBLIC_REPO } from '../../site/scripts/lib/public-repo.mjs';
import { CHECKS } from '../screen-reader/scenarios.mjs';
import { APPLICATION_CRITERIA, GALLERY_CHECK, READERS, REVIEW_CRITERIA } from './criteria.mjs';
import { isScreenReaderCheck } from './records.mjs';

const GALLERY_SCRIPT = 'scripts/check-gallery.mjs';
const GALLERY_EXCEPTIONS = 'scripts/gallery-check-exceptions.json';
const AXE_EXCEPTIONS = 'scripts/gallery-axe-exceptions.json';
/** Where shipped markup lives; a media element here makes captions a question. */
const SHIPPED = ['packages/ui/src', 'packages/view/src', 'examples/gallery/src/sections'];
const MEDIA = /<(?:audio|video)[\s>/]|\bnew Audio\(|createElement\(['"](?:audio|video)['"]\)/;

/** What shows that the gallery check still runs the check of this name. */
const listed = (name) => new RegExp(`const CHECKS = \\[[^\\]]*'${name}'`);
const GALLERY_PROOFS = {
  axe: /from '@axe-core\/playwright'/,
  'dark-themes': /const DARK_THEMES = new Set\(\[[^\]]*'dark'/,
  'forced-colors-focus': listed('forced-colors-focus'),
  'forced-colors-state': listed('forced-colors-state'),
  keyboard: listed('keyboard'),
  'mark-contrast': /from '\.\/lib\/gallery-contrast\.mjs'/,
  reflow: /const REFLOW_VIEWPORT = \{ width: 320,/,
  rtl: listed('rtl'),
  'target-size': listed('target-size'),
  'text-spacing': listed('text-spacing'),
};

const screenReader = (tool, browser) => ({ browser, tool });

export const FEATURES = [
  {
    feature: 'VoiceOver with Safari',
    how: 'A script drives VoiceOver through each component and compares what is spoken.',
    readers: [screenReader('VoiceOver', 'Safari')],
  },
  {
    feature: 'NVDA with Firefox and Chrome',
    how: 'A script drives NVDA through each component in both browsers and compares what is spoken.',
    readers: [screenReader('NVDA', 'Firefox'), screenReader('NVDA', 'Chrome')],
  },
  {
    criteria: ['2.1.1', '2.1.4', '2.4.3', '2.4.7'],
    feature: 'Keyboard',
    gallery: ['keyboard'],
    how: 'The gallery check presses Tab through the components and opens each overlay from the keyboard, in Chromium, Firefox and WebKit.',
    reviewed: 'keyboard use, focus order and visible focus',
  },
  {
    criteria: ['1.4.11'],
    feature: 'Sufficient contrast',
    gallery: ['axe', 'mark-contrast'],
    how: 'axe measures text contrast in every theme, and the gallery check measures field edges, highlighted rows and separator lines.',
    reviewed: 'other non-text contrast',
  },
  {
    feature: 'Dark interface',
    gallery: ['dark-themes', 'axe', 'mark-contrast'],
    how: 'The same axe and contrast checks run in each dark theme.',
  },
  {
    feature: 'Larger text',
    gallery: ['reflow', 'text-spacing'],
    gap: { text: 'Enlarging the text alone to 200% is not checked.' },
    how: 'The gallery check covers page zoom (no sideways scrolling at 320 CSS pixels wide) and wider text spacing.',
  },
  {
    feature: 'Narrow screens',
    gallery: ['reflow', 'rtl'],
    how: 'At 320 CSS pixels wide, nothing may scroll sideways, left to right or right to left.',
  },
  {
    feature: 'Target size',
    gallery: ['target-size'],
    how: 'Each enabled control or its label measures at least 24 by 24 CSS pixels, or has enough space around it.',
  },
  {
    criteria: ['1.4.1'],
    feature: 'Meaning without color alone',
    reviewed: 'each component (criterion 1.4.1)',
  },
  {
    feature: 'Reduced motion',
    gap: { issue: 477, text: 'No check covers every component.' },
    how: 'Unit tests cover the animation controller, accordion, drawer, progress bar, select and skeleton.',
    tests: [
      ['packages/view/src/animation-controller.test.ts', 'honors prefers-reduced-motion'],
      ['packages/ui/src/accordion.test.ts', 'transition off under reduced motion'],
      ['packages/ui/src/drawer.a11y.test.ts', 'runs no slide under prefers-reduced-motion'],
      ['packages/ui/src/progress.reduced-motion.test.ts', 'indeterminate progress, reduced motion'],
      ['packages/ui/src/select.test.ts', 'chevron transition under reduced motion'],
      ['packages/ui/src/sizes-and-states.browser.test.ts', 'the user asks for reduced motion'],
    ],
  },
  {
    feature: 'Windows high contrast',
    gallery: ['forced-colors-focus', 'forced-colors-state'],
    gap: { issue: 477, text: 'Other parts of the components are not checked.' },
    how: 'The gallery check emulates forced colors and checks focus outlines and shown states.',
  },
  {
    feature: 'Voice Control',
    how: 'Nothing runs Voice Control.',
    related: ['2.5.3'],
    reviewed: 'label in name only (criterion 2.5.3)',
  },
  {
    feature: 'Captions and audio descriptions',
    how: 'The components ship no audio or video.',
    notApplicable: '1.2.1-1.2.5',
  },
];

const readJson = (root, file) => JSON.parse(readFileSync(join(root, file), 'utf8'));

/** The files under `dir` that ship markup: its sources, without tests. */
const sourcesUnder = (root, dir) =>
  existsSync(join(root, dir))
    ? readdirSync(join(root, dir), { recursive: true })
        .filter((name) => /(?<!\.test)\.ts$/.test(name))
        .map((name) => `${dir}/${name}`)
    : [];

/** What the rows are held to, read from the repository at `root`. */
export function readFeatureSources(root) {
  return {
    axeExceptions: readJson(root, AXE_EXCEPTIONS),
    checkExceptions: readJson(root, GALLERY_EXCEPTIONS),
    gallery: readFileSync(join(root, GALLERY_SCRIPT), 'utf8'),
    media: SHIPPED.flatMap((dir) => sourcesUnder(root, dir)).filter((file) =>
      MEDIA.test(readFileSync(join(root, file), 'utf8'))
    ),
    test: (file) => (existsSync(join(root, file)) ? readFileSync(join(root, file), 'utf8') : null),
  };
}

function assertChecksExist(row, sources) {
  const gone = (what) => {
    throw new Error(`accessibility table, row "${row.feature}": ${what}`);
  };
  for (const check of [...(row.criteria ?? []), ...(row.related ?? [])]) {
    if (!Object.hasOwn(REVIEW_CRITERIA, check)) gone(`no record answers criterion ${check}`);
  }
  for (const { browser, tool } of row.readers ?? []) {
    if (!READERS.some((reader) => reader.tool === tool && reader.browser === browser)) {
      gone(`no record answers for ${tool} with ${browser}`);
    }
  }
  for (const name of row.gallery ?? []) {
    if (!GALLERY_PROOFS[name]?.test(sources.gallery)) {
      gone(`${GALLERY_SCRIPT} no longer runs "${name}"`);
    }
  }
  for (const [file, words] of row.tests ?? []) {
    if (!sources.test(file)?.includes(words)) gone(`${file} has no test of "${words}"`);
  }
  if (row.notApplicable !== undefined) {
    if (!Object.hasOwn(APPLICATION_CRITERIA, row.notApplicable)) {
      gone(`criteria.mjs no longer lists ${row.notApplicable} as the application's`);
    }
    if (sources.media.length > 0) gone(`${sources.media[0]} ships audio or video`);
  }
}

/** Which entries of a record answer each question the row asks of every section. */
function questionsOf(row) {
  const questions = (row.criteria ?? []).map((check) => (entry) => entry.check === check);
  for (const { browser, tool } of row.readers ?? []) {
    for (const check of Object.keys(CHECKS)) {
      questions.push(
        (entry) =>
          entry.check === check && entry.tool?.name === tool && entry.browser?.name === browser
      );
    }
  }
  if (row.gallery !== undefined) questions.push((entry) => entry.check === GALLERY_CHECK);
  return questions;
}

/**
 * Whether the entry is a result about the current code. `check-gallery` never counts as old: CI runs
 * that check again on every pull request that changes the code.
 */
const isCurrent = (entry) =>
  entry.result !== 'not-tested' && (!entry.stale || entry.check === GALLERY_CHECK);

/** The open bugs of the failing records and of the excepted gallery checks of `row`. */
function bugsOf(row, evidence, sources) {
  const questions = [
    ...questionsOf(row),
    ...(row.related ?? []).map((check) => (entry) => entry.check === check),
  ];
  const failed = evidence
    .flatMap(({ entries }) => entries)
    .filter((entry) => entry.result === 'fail' && questions.some((asks) => asks(entry)));
  const excepted = sources.checkExceptions.filter(({ check }) => row.gallery?.includes(check));
  return [...new Set([...failed, ...excepted].flatMap(({ issue }) => issue ?? []))].toSorted(
    (a, b) => a - b
  );
}

const issueLink = (issue) => `[#${issue}](${PUBLIC_REPO}/issues/${issue})`;

function statusOf(row, evidence, sources) {
  if (row.notApplicable !== undefined) return 'not applicable';
  const bugs = bugsOf(row, evidence, sources);
  const withBugs = (status) =>
    bugs.length === 0 ? status : `${status}, with open bugs ${bugs.map(issueLink).join(' ')}`;
  const questions = questionsOf(row);
  let answered = row.tests?.length ?? 0;
  let open = 0;
  for (const { entries } of evidence) {
    for (const asks of questions) {
      if (entries.some((entry) => asks(entry) && isCurrent(entry))) answered += 1;
      else open += 1;
    }
  }
  if (answered === 0) return withBugs('not tested');
  const excepted =
    row.gallery?.includes('axe') &&
    sources.axeExceptions.some(({ rule }) => rule.includes('contrast'));
  if (row.gap !== undefined || open > 0 || excepted) {
    return withBugs(
      open > 0 ? 'partly tested (results missing or older than the code)' : 'partly tested'
    );
  }
  return bugs.length === 0 ? 'tested' : `tested with open bugs ${bugs.map(issueLink).join(' ')}`;
}

/** The sections of `evidence` where a person answered one of `matches`. */
const byPerson = (evidence, matches) =>
  evidence.filter(({ entries }) =>
    entries.some((entry) => entry.method === 'human' && isCurrent(entry) && matches(entry))
  ).length;

function howOf(row, evidence) {
  const parts = row.how === undefined ? [] : [row.how];
  if (row.reviewed !== undefined) {
    const checks = row.criteria ?? row.related;
    const people = byPerson(evidence, ({ check }) => checks.includes(check));
    parts.push(
      people === 0
        ? `An AI agent reviews ${row.reviewed}; no person has.`
        : `An AI agent reviews ${row.reviewed}, and a person has for ${people} of ${evidence.length} components.`
    );
  }
  if (row.readers !== undefined) {
    const people = byPerson(
      evidence,
      (entry) =>
        isScreenReaderCheck(entry.check) &&
        row.readers.some(({ tool }) => tool === entry.tool?.name)
    );
    if (people > 0) {
      parts.push(`A person has listened to ${people} of ${evidence.length} components.`);
    }
  }
  if (row.gap !== undefined) {
    const { issue, text } = row.gap;
    parts.push(issue === undefined ? text : `${text} See ${issueLink(issue)}.`);
  }
  return parts.join(' ');
}

const EVERY_CHANGE =
  'Every pull request that changes more than documentation, and every push to `main`';

function oftenOf(row) {
  const parts = [];
  if (row.gallery !== undefined) parts.push(`${EVERY_CHANGE}.`);
  if (row.tests !== undefined) parts.push('Every pull request and every push to `main`.');
  if (row.readers !== undefined) {
    parts.push('Started by hand after a component changes. Required for a release.');
  }
  if (row.reviewed !== undefined) {
    const again = 'repeated after a component changes. Required for a release.';
    parts.push(row.gallery === undefined ? `R${again.slice(1)}` : `Review: ${again}`);
  }
  if (row.notApplicable !== undefined) parts.push('Every pull request and every push to `main`.');
  return parts.join(' ');
}

/** The rows of the table: `{ feature, status, how, often }`. Throws on a check that is gone. */
export function featureRows(evidence, sources, features = FEATURES) {
  return features.map((row) => {
    assertChecksExist(row, sources);
    return {
      feature: row.feature,
      how: howOf(row, evidence),
      often: oftenOf(row),
      status: statusOf(row, evidence, sources),
    };
  });
}

/** A Markdown table padded as oxfmt pads it, so a stamped copy passes the format check. */
function table(rows) {
  const widths = rows[0].map((_, column) => Math.max(...rows.map((row) => row[column].length)));
  const line = (row) => `| ${row.map((cell, i) => cell.padEnd(widths[i])).join(' | ')} |`;
  return [
    line(rows[0]),
    line(widths.map((width) => '-'.repeat(width))),
    ...rows.slice(1).map(line),
  ];
}

/** What a person has heard, from the `human` entries of the records. */
function hearing(evidence) {
  const heard = byPerson(evidence, ({ check }) => isScreenReaderCheck(check));
  return heard === 0
    ? 'No person who uses a screen reader has reviewed them yet.'
    : `A person has listened to ${heard} of ${evidence.length} components with a screen reader.`;
}

/**
 * The sentence above the table, the table and what blocks a release, as Markdown. `results` is the
 * link to the per-component results.
 */
export function featureSection(evidence, sources, { results }) {
  const rows = featureRows(evidence, sources);
  return [
    `This table describes what is tested in the components. An app built with them must still be tested itself. ${hearing(evidence)}`,
    '',
    ...table([
      ['Feature', 'Status', 'How it is checked', 'How often'],
      ...rows.map(({ feature, status, how, often }) => [feature, status, how, often]),
    ]),
    '',
    `A release is blocked while a screen reader or review result is missing, older than the component's code, or still open without the owner's approval. A result stays valid while that code is unchanged. A recorded failure with a filed bug does not block a release. [Results for each component](${results}).`,
  ].join('\n');
}
