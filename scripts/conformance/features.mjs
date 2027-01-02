// The table of accessibility features in the root README and on the docs site's /conformance/ page,
// by the features people use. Each row names the evidence it rests on; its status is computed from
// that evidence and never written here. A result counts whether or not the code changed since it was
// recorded, so a component change alone never changes the table; a release is held to current results
// (evidence.mjs). The README shows `by`, the docs site `how` and how often.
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
import {
  APPLICATION_CRITERIA,
  GALLERY_CHECK,
  READERS,
  REVIEW_CRITERIA,
  TECHNOLOGIES,
} from './criteria.mjs';
import { CHECKS as GALLERY_CHECKS, DARK_THEMES, REFLOW_VIEWPORT } from '../lib/gallery/config.mjs';
import { isBy, isScreenReaderCheck, technologyOf } from './records.mjs';

const GALLERY_SCRIPT = 'scripts/check-gallery.mjs';
const THEME_CHECK = 'scripts/lib/gallery/theme.mjs';
const GALLERY_EXCEPTIONS = 'scripts/gallery-check-exceptions.json';
const AXE_EXCEPTIONS = 'scripts/gallery-axe-exceptions.json';
/** Where shipped markup lives; a media element here makes captions a question. */
const SHIPPED = ['packages/ui/src', 'packages/view/src', 'examples/gallery/src/sections'];
const MEDIA = /<(?:audio|video)[\s>/]|\bnew Audio\(|createElement\(['"](?:audio|video)['"]\)/;

/** Whether the gallery check still runs the check of this name. */
const listed = (name) => (gallery) => gallery.checks.includes(name);
const GALLERY_PROOFS = {
  axe: ({ themeCheck }) => themeCheck.includes("from '@axe-core/playwright'"),
  'dark-themes': ({ darkThemes }) => darkThemes.has('dark'),
  'forced-colors-focus': listed('forced-colors-focus'),
  'forced-colors-shape': listed('forced-colors-shape'),
  'forced-colors-state': listed('forced-colors-state'),
  keyboard: listed('keyboard'),
  'mark-contrast': ({ themeCheck }) => themeCheck.includes("from '../gallery-contrast.mjs'"),
  'reduced-motion': listed('reduced-motion'),
  reflow: ({ reflowWidth }) => reflowWidth === 320,
  rtl: listed('rtl'),
  'target-size': listed('target-size'),
  'text-size': listed('text-size'),
  'text-spacing': listed('text-spacing'),
};

const screenReader = (tool, platform, browser) => ({ browser, platform, tool });

const technologyNamed = (name) =>
  /** @type {(typeof TECHNOLOGIES)[number]} */ (TECHNOLOGIES.find((item) => item.name === name));

/** A row for a technology that is not required: "not tested" until a record of it exists. */
const unscripted = (name, more) => ({
  by: '-',
  feature: name,
  how: `No script runs ${name} (${technologyNamed(name).platforms.join(', ')}).`,
  technology: name,
  ...more,
});

export const FEATURES = [
  {
    by: 'Script driving VoiceOver',
    feature: 'VoiceOver with Safari',
    how: 'A script drives VoiceOver through each component and compares what is spoken.',
    readers: [screenReader('VoiceOver', 'macOS', 'Safari')],
  },
  {
    by: 'Script driving NVDA',
    feature: 'NVDA with Firefox and Chrome',
    how: 'A script drives NVDA through each component in both browsers and compares what is spoken.',
    readers: [
      screenReader('NVDA', 'Windows', 'Firefox'),
      screenReader('NVDA', 'Windows', 'Chrome'),
    ],
  },
  unscripted('VoiceOver on iOS'),
  unscripted('TalkBack'),
  unscripted('JAWS'),
  unscripted('Narrator'),
  {
    criteria: ['2.1.1', '2.1.4', '2.4.3', '2.4.7'],
    by: 'Automated, 3 browser engines; AI review',
    feature: 'Keyboard',
    gallery: ['keyboard'],
    how: 'The gallery check presses Tab through the components and opens each overlay from the keyboard, in Chromium, Firefox and WebKit.',
    reviewed: 'keyboard use, focus order and visible focus',
  },
  {
    criteria: ['1.4.11'],
    by: 'Automated, every theme; AI review',
    feature: 'Sufficient contrast',
    gallery: ['axe', 'mark-contrast'],
    how: 'axe measures text contrast in every theme, and the gallery check measures field edges, highlighted rows and separator lines.',
    reviewed: 'other non-text contrast',
  },
  {
    by: 'Automated',
    feature: 'Dark interface',
    gallery: ['dark-themes', 'axe', 'mark-contrast'],
    how: 'The same axe and contrast checks run in each dark theme.',
  },
  {
    by: 'Automated',
    feature: 'Larger text',
    gallery: ['reflow', 'text-spacing', 'text-size'],
    how: 'The gallery check covers page zoom (no sideways scrolling at 320 CSS pixels wide), wider text spacing and a root font size of 200%, on the page and in each open overlay. A browser’s text-only zoom is not run.',
  },
  {
    by: 'Automated',
    feature: 'Narrow screens',
    gallery: ['reflow', 'rtl'],
    how: 'At 320 CSS pixels wide, nothing may scroll sideways, left to right or right to left.',
  },
  {
    by: 'Automated',
    feature: 'Target size',
    gallery: ['target-size'],
    how: 'Each enabled control or its label measures at least 24 by 24 CSS pixels, or has enough space around it, at the default and at the compact density.',
  },
  {
    criteria: ['1.4.1'],
    by: 'AI review only',
    feature: 'Meaning without color alone',
    reviewed: 'each component (criterion 1.4.1)',
  },
  {
    by: 'Automated, 3 browser engines',
    feature: 'Reduced motion',
    gallery: ['reduced-motion'],
    how: 'The gallery check asks for reduced motion, then opens each overlay, operates the controls and records every animation: only short fades and the ring of a loading indicator may run. Unit tests cover single components.',
    tests: [
      [
        'packages/view/src/virtual-list.reorder-animation.test.ts',
        'without animating when prefers-reduced-motion',
      ],
      ['packages/ui/src/accordion.test.ts', 'transition off under reduced motion'],
      ['packages/ui/src/drawer.a11y.test.ts', 'runs no slide under prefers-reduced-motion'],
      ['packages/view/src/overlays/overlay-motion.test.ts', 'reduced motion'],
      ['packages/ui/src/progress.reduced-motion.test.ts', 'indeterminate progress, reduced motion'],
      ['packages/ui/src/select.test.ts', 'chevron transition under reduced motion'],
      ['packages/ui/src/sizes-and-states.browser.test.ts', 'the user asks for reduced motion'],
    ],
  },
  {
    by: 'Automated, emulated in 2 browser engines',
    feature: 'Windows high contrast',
    gallery: ['forced-colors-focus', 'forced-colors-state', 'forced-colors-shape'],
    how: 'The gallery check emulates forced colors in Chromium and Firefox and checks focus outlines, shown states, the shapes of controls, fields and popups, and icons. Unit tests check that status tones differ. Windows itself is not tested.',
    tests: [
      [
        'packages/ui/src/tone-forced-colors.test.ts',
        'gives every tone a distinct combination of forced-colors classes',
      ],
    ],
  },
  unscripted('Voice Control', {
    related: ['2.5.3'],
    reviewed: 'label in name only (criterion 2.5.3)',
  }),
  unscripted('Voice Access'),
  unscripted('Switch Control'),
  unscripted('Switch Access'),
  unscripted('Screen magnifiers'),
  {
    by: 'No media shipped',
    feature: 'Captions and audio descriptions',
    how: 'The components ship no audio or video.',
    notApplicable: '1.2.1-1.2.5',
  },
];

const readJson = (root, file) => JSON.parse(readFileSync(join(root, file), 'utf8'));

/** The files under `dir` that ship markup: its sources, without tests. */
const sourcesUnder = (root, dir) =>
  existsSync(join(root, dir))
    ? readdirSync(join(root, dir), { encoding: 'utf8', recursive: true })
        .filter((name) => /(?<!\.test)\.ts$/.test(name))
        .map((name) => `${dir}/${name}`)
    : [];

/** What the rows are held to, read from the repository at `root`. */
export function readFeatureSources(root) {
  return {
    axeExceptions: readJson(root, AXE_EXCEPTIONS),
    checkExceptions: readJson(root, GALLERY_EXCEPTIONS),
    gallery: {
      checks: GALLERY_CHECKS,
      darkThemes: DARK_THEMES,
      reflowWidth: REFLOW_VIEWPORT.width,
      themeCheck: readFileSync(join(root, THEME_CHECK), 'utf8'),
    },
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
  for (const { browser, platform, tool } of row.readers ?? []) {
    if (
      !READERS.some((reader) =>
        isBy(reader)({ browser: { name: browser }, platform, tool: { name: tool } })
      )
    ) {
      gone(`no record answers for ${tool} with ${browser}`);
    }
  }
  if (row.technology !== undefined && technologyNamed(row.technology) === undefined) {
    gone(`criteria.mjs no longer lists ${row.technology}`);
  }
  for (const name of row.gallery ?? []) {
    if (!GALLERY_PROOFS[name]?.(sources.gallery)) {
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

const isOfRow = (row) => (entry) => technologyOf(entry)?.name === row.technology;

/** Which entries of a record answer each question the row asks of every section. */
function questionsOf(row) {
  const questions = (row.criteria ?? []).map((check) => (entry) => entry.check === check);
  for (const reader of row.readers ?? []) {
    for (const check of Object.keys(CHECKS)) {
      questions.push((entry) => entry.check === check && isBy(reader)(entry));
    }
  }
  if (row.technology !== undefined) {
    const { platforms, screenReader: heard } = technologyNamed(row.technology);
    for (const platform of platforms) {
      const by = (entry) => entry.platform === platform && isOfRow(row)(entry);
      if (!heard) questions.push(by);
      else {
        for (const check of Object.keys(CHECKS)) {
          questions.push((entry) => entry.check === check && by(entry));
        }
      }
    }
  }
  if (row.gallery !== undefined) questions.push((entry) => entry.check === GALLERY_CHECK);
  return questions;
}

/** Whether the entry is a result, however old the code it was made on. */
const isResult = (entry) => entry.result !== 'not-tested';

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
      if (entries.some((entry) => asks(entry) && isResult(entry))) answered += 1;
      else open += 1;
    }
  }
  if (answered === 0) return withBugs('not tested');
  const excepted =
    row.gallery?.includes('axe') &&
    sources.axeExceptions.some(({ rule }) => rule.includes('contrast'));
  if (row.gap !== undefined || open > 0 || excepted) {
    const why = [row.gap?.status, open > 0 ? 'some results are missing' : undefined].filter(
      Boolean
    );
    return withBugs(why.length === 0 ? 'partly tested' : `partly tested: ${why.join('; ')}`);
  }
  return bugs.length === 0 ? 'tested' : `tested with open bugs ${bugs.map(issueLink).join(' ')}`;
}

/** Whether the entry is by one of the row's screen readers. */
const byReaderOf = (row) => (entry) =>
  row.readers?.some(
    ({ platform, tool }) => tool === entry.tool?.name && platform === entry.platform
  ) ?? false;

/** The sections of `evidence` where a person answered one of `matches`. */
const byPerson = (evidence, matches) =>
  evidence.filter(({ entries }) =>
    entries.some((entry) => entry.method === 'human' && isResult(entry) && matches(entry))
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
      (entry) => isScreenReaderCheck(entry.check) && byReaderOf(row)(entry)
    );
    if (people > 0) {
      parts.push(`A person has listened to ${people} of ${evidence.length} components.`);
    }
  }
  if (row.technology !== undefined) {
    const people = byPerson(evidence, isOfRow(row));
    parts.push(
      people === 0
        ? 'No person has recorded a result.'
        : `A person has recorded results for ${people} of ${evidence.length} components.`
    );
  }
  if (row.gap !== undefined) {
    const { issue, text } = row.gap;
    parts.push(issue === undefined ? text : `${text} See ${issueLink(issue)}.`);
  }
  return parts.join(' ');
}

/** `by`, with the people the records name added, so the short column never leaves one out. */
function byOf(row, evidence) {
  if (row.technology !== undefined) {
    const sections = byPerson(evidence, isOfRow(row));
    if (sections > 0) return `A person, ${sections} of ${evidence.length} components`;
    const scripted = evidence.some(({ entries }) =>
      entries.some((entry) => isResult(entry) && isOfRow(row)(entry))
    );
    return scripted ? 'A script' : row.by;
  }
  const checks = row.criteria ?? row.related;
  const people = byPerson(evidence, (entry) =>
    isScreenReaderCheck(entry.check) ? byReaderOf(row)(entry) : checks?.includes(entry.check)
  );
  return people === 0 ? row.by : `${row.by}; a person, ${people} of ${evidence.length} components`;
}

const EVERY_CHANGE =
  'Every pull request that changes more than documentation, and every push to `main`';

/** How often the row's checks run; empty where nothing tests the feature. */
function oftenOf(row) {
  const parts = [];
  if (row.gallery !== undefined) parts.push(`${EVERY_CHANGE}.`);
  if (row.tests !== undefined) parts.push('Every pull request and every push to `main`.');
  if (row.readers !== undefined) {
    parts.push('Started by hand after a component changes. Required for a release.');
  }
  if (row.criteria !== undefined) {
    const again = 'repeated after a component changes. Required for a release.';
    parts.push(row.gallery === undefined ? `R${again.slice(1)}` : `Review: ${again}`);
  }
  return parts.join(' ');
}

/** The rows of the table: `{ feature, status, by, how, often }`. Throws on a check that is gone. */
export function featureRows(evidence, sources, features = FEATURES) {
  return features.map((row) => {
    assertChecksExist(row, sources);
    return {
      by: byOf(row, evidence),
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

const COLUMNS = {
  full: [
    ['Feature', 'feature'],
    ['Status', 'status'],
    ['How it is checked', 'how'],
    ['How often', 'often'],
  ],
  short: [
    ['Feature', 'feature'],
    ['Status', 'status'],
    ['Checked by', 'by'],
  ],
};

/**
 * The sentence above the table, the table and what holds a release back, as Markdown. `results` is
 * the link to the per-component results; `columns` is `short` for the README, `full` for the docs.
 */
export function featureSection(evidence, sources, { columns, results }) {
  const shown = COLUMNS[columns];
  return [
    `This table describes what is tested in the components. An app built with them must still be tested itself. ${hearing(evidence)}`,
    '',
    ...table([
      shown.map(([title]) => title),
      ...featureRows(evidence, sources).map((row) => shown.map(([, key]) => row[key])),
    ]),
    '',
    `A review result, or one of NVDA or VoiceOver on macOS, can be older than the code on \`main\`; a release cannot be made with one that is, and only a prerelease of 0.1.0 can. A release is also blocked while one of these is missing or untested, and by any failed result, unless the owner has approved it. The other assistive technologies hold no release back until they fail. [Results for each component](${results}).`,
  ].join('\n');
}
