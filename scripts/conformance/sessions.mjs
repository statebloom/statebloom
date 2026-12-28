// The sessions with people who use assistive technology: one file each in
// packages/ui/conformance/sessions/. A session does not belong to one component, so it is no entry of
// a record; packages/ui/conformance/sessions/README.md has the format. Nothing in a session names a
// person: a field that is not listed here is refused.
import { PLATFORMS, TOUCH_PLATFORMS } from './criteria.mjs';

export const SESSIONS_DIR = 'packages/ui/conformance/sessions';

const isObject = (value) => typeof value === 'object' && value !== null && !Array.isArray(value);
const isText = (value) => typeof value === 'string' && value.trim() !== '';
const isList = (value) => Array.isArray(value) && value.length > 0;
const isDate = (value) =>
  typeof value === 'string' &&
  /^\d{4}-\d{2}-\d{2}$/.test(value) &&
  !Number.isNaN(Date.parse(value)) &&
  new Date(value).toISOString().startsWith(value);

/** What is wrong with the fields of `value`, one of `fields` each, named `label`. */
function unknownFields(value, fields, label) {
  return Object.keys(value)
    .filter((field) => !fields.includes(field))
    .map((field) => `${label}has an unknown field "${field}"`);
}

function technologyProblems(item, label) {
  if (!isObject(item)) return [`${label}is not an object`];
  const problems = unknownFields(item, ['name', 'version', 'platform', 'device'], label);
  if (!isText(item.name)) problems.push(`${label}needs a name`);
  if (!isText(item.version)) problems.push(`${label}needs a version`);
  if (!PLATFORMS.includes(item.platform)) {
    problems.push(`${label}needs a platform: ${PLATFORMS.join(', ')}`);
  } else if (TOUCH_PLATFORMS.includes(item.platform) ? !isText(item.device) : 'device' in item) {
    problems.push(`${label}needs a device on iOS and Android, and none elsewhere`);
  }
  return problems;
}

function findingProblems(finding, label) {
  if (!isObject(finding)) return [`${label}is not an object`];
  const problems = unknownFields(finding, ['text', 'issue', 'reason'], label);
  if (!isText(finding.text)) problems.push(`${label}needs a text`);
  const filed = Number.isInteger(finding.issue) && finding.issue > 0;
  if (filed === isText(finding.reason)) {
    problems.push(`${label}needs an issue, or a reason why it has none`);
  }
  return problems;
}

/** What is wrong with a parsed session file, as messages. */
export function sessionProblems(session) {
  if (!isObject(session)) return ['is not an object'];
  const fields = ['date', 'way', 'technology', 'commit', 'tasks', 'findings'];
  const problems = unknownFields(session, fields, '');
  if (!isDate(session.date)) problems.push('needs a date, YYYY-MM-DD');
  if (!isText(session.way)) problems.push('needs a way: how the person works with the computer');
  if (!isList(session.technology)) problems.push('needs the technology that was used');
  else {
    for (const [index, item] of session.technology.entries()) {
      problems.push(...technologyProblems(item, `technology ${index} `));
    }
  }
  if (typeof session.commit !== 'string' || !/^[0-9a-f]{40}$/.test(session.commit)) {
    problems.push('needs the full hash of the commit that was used');
  }
  if (!isList(session.tasks) || !session.tasks.every(isText)) problems.push('needs the tasks');
  if (!Array.isArray(session.findings)) problems.push('needs findings, an empty list for none');
  else {
    for (const [index, finding] of session.findings.entries()) {
      problems.push(...findingProblems(finding, `finding ${index} `));
    }
  }
  return problems;
}
