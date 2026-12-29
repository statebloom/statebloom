// scripts/lib/gallery/exceptions.mjs: the exception lists of check:gallery, and which entry covers a problem. Pure: the caller
// reads the files.
//
// scripts/gallery-axe-exceptions.json lists violations that are accepted for now, as
// `{ rule, section, themes?, target?, reason }`. A match is reported as excepted and does not
// fail. In a full run (all themes, all sections) an entry that matched nothing fails the check, so
// the list cannot go stale. `section` is a section id, or `(page)` for the frame around the demos.
// `target` is a substring of the axe selector.
//
// scripts/gallery-check-exceptions.json does the same for the other checks, as
// `{ check, section, target?, issue | wcag, when?, reason }`. `target` is a substring of the
// problem's element label (`tag#id[role=…] "name"`). A `touch-target` entry has neither `issue` nor
// `wcag`: it is an exception from the library's own rule, and its reason says why. An entry names either `issue`, the open issue
// that owns the failure (the entry goes stale, and so fails, once that fix lands), or, for
// target-size only, `wcag`, the SC 2.5.8 exception that applies: `spacing` (verified: it covers only
// a target whose 24 CSS px circle meets no other target), `inline`, `user-agent`, `essential` or
// `equivalent`. `when: "macos-default-tab"` limits an entry to WebKit on macOS with keyboard
// navigation off (scripts/check-gallery.mjs). These entries are judged stale on a run that includes the light theme
// and every section, in every engine for an entry without `when`, or in that mode for one with it.
// The exceptions list currently has no `macos-default-tab` entries.
import { CHECKS, SetupError, THEMES } from './config.mjs';

/**
 * SC 2.5.8's exceptions a target-size entry may name instead of an issue. `spacing` is verified:
 * the entry covers only an undersized target whose 24 CSS px circle meets no other target.
 */
const TARGET_SIZE_WCAG_EXCEPTIONS = ['spacing', 'inline', 'user-agent', 'essential', 'equivalent'];
/** The run conditions a check exception's `when` may name. */
export const CONDITIONS = ['macos-default-tab'];

/**
 * The entries of scripts/gallery-axe-exceptions.json, each with the number of violations it matched so far.
 *
 * @param {any} entries
 * @param {string} file for the message about a wrong entry
 */
export function readAxeExceptions(entries, file) {
  if (!Array.isArray(entries)) throw new SetupError(`${file} must be a JSON array.`);
  for (const [index, entry] of entries.entries()) {
    const ok =
      typeof entry?.rule === 'string' &&
      typeof entry.section === 'string' &&
      typeof entry.reason === 'string' &&
      entry.reason !== '' &&
      (entry.themes === undefined ||
        (Array.isArray(entry.themes) && entry.themes.every((id) => THEMES.includes(id)))) &&
      (entry.target === undefined || typeof entry.target === 'string');
    if (!ok) {
      throw new SetupError(
        `${file} entry ${index} must be { rule, section, themes?, target?, reason } with a known theme list and a non-empty reason.`
      );
    }
  }
  return entries.map((entry) => ({ ...entry, matched: 0 }));
}

/**
 * The same for scripts/gallery-check-exceptions.json.
 *
 * @param {any} entries
 * @param {string} file
 */
export function readCheckExceptions(entries, file) {
  if (!Array.isArray(entries)) {
    throw new SetupError(`${file} must be a JSON array.`);
  }
  for (const [index, entry] of entries.entries()) {
    const owned = Number.isInteger(entry?.issue) && entry.issue > 0;
    const ownRule = entry?.check === 'touch-target';
    const wcag = entry?.check === 'target-size' && TARGET_SIZE_WCAG_EXCEPTIONS.includes(entry.wcag);
    const ok =
      CHECKS.includes(entry?.check) &&
      typeof entry.section === 'string' &&
      (entry.target === undefined || typeof entry.target === 'string') &&
      typeof entry.reason === 'string' &&
      entry.reason !== '' &&
      (ownRule ? !owned && !wcag : owned !== wcag) &&
      (entry.issue === undefined || owned) &&
      (entry.wcag === undefined || wcag) &&
      (entry.when === undefined || CONDITIONS.includes(entry.when));
    if (!ok) {
      throw new SetupError(
        `${file} entry ${index} must be { check, section, target?, issue | wcag, when?, reason }: ` +
          `check one of ${CHECKS.join(', ')}; issue the number of the open issue that owns the failure, ` +
          `or, for target-size only, wcag one of ${TARGET_SIZE_WCAG_EXCEPTIONS.join(', ')}; ` +
          `neither for touch-target; ` +
          `when one of ${CONDITIONS.join(', ')}; a non-empty reason.`
      );
    }
  }
  return entries.map((entry) => ({ ...entry, matched: 0 }));
}

/**
 * Splits a check's problems (`{ section, target, message, spaced? }`) into the ones an entry of
 * scripts/gallery-check-exceptions.json covers and the rest, in a run under `condition` (null, or
 * one of CONDITIONS). Returns the failure lines.
 */
export function applyCheckExceptions(check, problems, exceptions, condition) {
  const failing = [];
  let excepted = 0;
  for (const problem of problems) {
    const entry = exceptions.find(
      (candidate) =>
        (candidate.when === undefined || candidate.when === condition) &&
        candidate.check === check &&
        candidate.section === problem.section &&
        (candidate.target === undefined || problem.target.includes(candidate.target)) &&
        (candidate.wcag !== 'spacing' || problem.spaced === true)
    );
    if (entry) {
      entry.matched += 1;
      excepted += 1;
    } else {
      failing.push(`${problem.section}: ${problem.message}`);
    }
  }
  return { failing, excepted };
}

/** The entry that covers an axe violation, if one does. */
export function findException(exceptions, { rule, section, theme, target }) {
  return exceptions.find(
    (entry) =>
      entry.rule === rule &&
      entry.section === section &&
      (entry.themes === undefined || entry.themes.includes(theme)) &&
      (entry.target === undefined || target.includes(entry.target))
  );
}
