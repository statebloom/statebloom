// What StateBloom may say in public about accessibility, and what the conformance records must hold
// before it does. scripts/statebloom-guards/accessibility-claims.mjs holds the published text to it.
//
// A sentence with claim wording (CLAIMS below) is published only when one of these is true:
//   - the records support the claim (`unsupported` returns nothing);
//   - the wording is one of TERMS: a technical term that names a thing and cannot promise anything;
//   - the sentence is in reviewed-wording.json, with the reason why it claims nothing about StateBloom.
//     The list holds whole sentences, so an edited sentence is reviewed again, and an entry that
//     matches nothing any more fails the guard.
// The patterns only find candidates. They are wide on purpose: a sentence they catch wrongly costs one
// line in the list, and one they miss is a claim nobody checked.
import { CHECKS } from '../screen-reader/scenarios.mjs';
import { TECHNOLOGIES } from './criteria.mjs';

/**
 * The failures the owner accepted as known gaps, as `{ issue, reason }`. A `fail` whose issue is not
 * here keeps "accessible" unsupported. Only the owner adds one.
 */
export const APPROVED_GAPS = [];

/** Technical terms that contain a claim word, dropped before the wording is matched. */
export const TERMS = [
  'accessible name',
  'accessible names',
  'accessible-name',
  'accessible description',
  'accessible descriptions',
  'accessible label',
  'accessible labels',
  'accessible title',
  'accessibility tree',
  'a11y tree',
  'a11y.test.ts',
  // The name of success criterion 3.3.8.
  'Accessible Authentication',
  // From the definition of "Not Evaluated" that the template of the conformance report prints.
  'This can only be used in WCAG Level AAA criteria',
];

/** Per section, the screen reader checks no person has answered against the current code. */
function unheard(evidence) {
  const missing = [];
  for (const { entries, id } of evidence) {
    const heard = (check) =>
      entries.some(
        (entry) =>
          entry.check === check &&
          entry.method === 'human' &&
          !entry.stale &&
          entry.result !== 'not-tested'
      );
    const checks = Object.keys(CHECKS).filter((check) => !heard(check));
    if (checks.length > 0) missing.push(id);
  }
  return missing.length === 0
    ? []
    : [
        `no current human screen reader result for ${missing.length} of ${evidence.length} sections (${missing.slice(0, 3).join(', ')}${missing.length > 3 ? ', …' : ''})`,
      ];
}

function incomplete(evidence) {
  const ids = evidence.filter(({ problems }) => problems.length > 0).map(({ id }) => id);
  return ids.length === 0 ? [] : [`incomplete records: ${ids.slice(0, 3).join(', ')}`];
}

const failures = (evidence) =>
  evidence.flatMap(({ entries, id }) =>
    entries
      .filter(({ result }) => result === 'fail')
      .map(({ check, issue }) => ({ issue, text: `${id} fails ${check} (#${issue})` }))
  );

/** `text` has a word of `subject` and, anywhere beside it, one of `verb`. */
const both = (subject, verb) => (text) => subject.test(text) && verb.test(text);

/** Words that say something was done with, or works with, a technology. */
const TRIED =
  /\b(?:test(?:ed|s|ing)?|verified|checked|certified|works?|working|support(?:s|ed)?|compatib\w+|friendly|ready|optimi[sz]ed|proven|audited|announce[ds]?|operable|usable|accessible)\b/i;

const PLATFORM_WORDS = {
  Android: /\bAndroid\b/,
  iOS: /\b(?:iOS|iPadOS|iPhone|iPad)\b/,
  macOS: /\b(?:macOS|Mac)\b/,
  Windows: /\bWindows\b/,
};

/** Per spoken name of an assistive technology of criteria.mjs, the tools a record of it names. */
const NAMED = [
  ['nvda', /\bNVDA\b/, ['NVDA']],
  ['voiceover', /\bVoiceOver\b/, ['VoiceOver']],
  ['talkback', /\bTalkBack\b/, ['TalkBack']],
  ['jaws', /\bJAWS\b/, ['JAWS']],
  ['narrator', /\bNarrator\b/, ['Narrator']],
  ['voice-control', /\bvoice control\b/i, ['Voice Control']],
  ['voice-access', /\bvoice access\b/i, ['Voice Access']],
  ['switch-control', /\bswitch control\b/i, ['Switch Control']],
  ['switch-access', /\bswitch access\b/i, ['Switch Access']],
  [
    'magnifier',
    /\b(?:screen[- ]?magnifiers?|magnifiers?|screen magnification|ZoomText)\b/i,
    ['Magnifier', 'ZoomText', 'Zoom', 'Magnification'],
  ],
];

/**
 * Per platform `text` names, or else per platform of the technology, the sections no person has a
 * current result for with it: of each screen reader check for a screen reader, of any check otherwise.
 */
function untried(evidence, tools, text) {
  const technologies = TECHNOLOGIES.filter((item) =>
    item.tools.some((tool) => tools.includes(tool))
  );
  const all = [...new Set(technologies.flatMap(({ platforms }) => platforms))];
  const named = all.filter((platform) => PLATFORM_WORDS[platform].test(text));
  const questions = technologies[0].screenReader ? Object.keys(CHECKS) : [undefined];
  return (named.length > 0 ? named : all).flatMap((platform) => {
    const missing = evidence.filter(({ entries }) =>
      questions.some(
        (check) =>
          !entries.some(
            (entry) =>
              entry.method === 'human' &&
              !entry.stale &&
              entry.result !== 'not-tested' &&
              entry.platform === platform &&
              tools.includes(entry.tool?.name) &&
              (check === undefined || entry.check === check)
          )
      )
    );
    return missing.length === 0
      ? []
      : [
          `no current result by a person with ${tools[0]} on ${platform} for ${missing.length} of ${evidence.length} sections`,
        ];
  });
}

/**
 * The claims. `matches` finds wording that may make the claim in one sentence; `unsupported` returns
 * why the evidence (evidence.mjs) does not support it, empty when it does.
 */
export const CLAIMS = [
  {
    id: 'accessible',
    says: 'StateBloom or its components are accessible',
    matches: (text) =>
      /\baccessibl[ey]\b/i.test(text) ||
      both(
        /\b(?:accessibility|a11y)\b/i,
        /\b(?:built[- ]in|baked[- ]in|by default|out of the box|first|ready|guarantee[ds]?|complete|full|fully|compliant|tested|verified|audited|checked|proven|certified|excellent|great|best|strong|robust|outstanding)\b/i
      )(text),
    unsupported: (evidence, approvedGaps = APPROVED_GAPS) => [
      ...incomplete(evidence),
      ...unheard(evidence),
      ...failures(evidence)
        .filter(({ issue }) => !approvedGaps.some((gap) => gap.issue === issue))
        .map(({ text }) => `${text}, which is not an approved known gap`),
    ],
  },
  {
    id: 'wcag',
    says: 'StateBloom or its components conform to WCAG or a law built on it',
    matches: (text) =>
      /\bconformant\b/i.test(text) ||
      both(
        /\b(?:WCAG|Section 508|EN 301 549|ADA|EAA)\b/,
        /\b(?:conform\w*|compl(?:y|ies|ied|iant|iance)|certif\w+|meet(?:s|ing)?|met|satisf\w+|pass(?:es|ed|ing)?|follow(?:s|ed|ing)?|adher\w+|align(?:s|ed)?|built (?:to|for|against)|tested|verified|audited|AAA?)\b/i
      )(text),
    unsupported: (evidence) => [
      ...incomplete(evidence),
      ...unheard(evidence),
      ...failures(evidence).map(({ text }) => text),
      ...evidence.flatMap(({ entries, id }) => {
        const open = entries.filter((entry) => entry.stale || entry.result === 'not-tested');
        return open.length === 0
          ? []
          : [`${id} has ${open.length} results that are missing or stale`];
      }),
    ],
  },
  {
    id: 'screen-reader',
    says: 'StateBloom or its components were tested with a screen reader',
    matches: both(
      /\b(?:screen[- ]?readers?|assistive tech\w*|NVDA|JAWS|VoiceOver|TalkBack|Narrator)\b/i,
      /\b(?:test(?:ed|s|ing)?|verified|checked|certified|works?|working|support(?:s|ed)?|compatib\w+|friendly|ready|optimi[sz]ed|proven|audited|announce[ds]?|operable|usable|accessible)\b/i
    ),
    unsupported: (evidence) => [...incomplete(evidence), ...unheard(evidence)],
  },
  ...NAMED.map(([id, name, tools]) => ({
    id,
    says: `StateBloom or its components were tested with ${tools[0]}`,
    matches: both(name, TRIED),
    unsupported: (evidence, _approvedGaps, text = '') => [
      ...incomplete(evidence),
      ...untried(evidence, tools, text),
    ],
  })),
];

/** The claims `sentence` may make, its technical terms left out. */
export function claimsIn(sentence) {
  let text = sentence;
  for (const term of TERMS) {
    text = text.replaceAll(new RegExp(`\\b${term}\\b`, 'gi'), ' ');
  }
  return CLAIMS.filter(({ matches }) => matches(text));
}
