// gallery-stale.mjs: which entries of the gallery exception lists a run of check:gallery left unused.
//
// scripts/gallery-axe-exceptions.json and scripts/gallery-check-exceptions.json accept known
// failures, and an entry that matched nothing must fail so the lists cannot go stale. Whether an
// entry can be judged depends on what ran: an axe entry on every engine, theme and section; a check
// entry on the light theme and every section, in every engine unless it has `when`, in which case
// under that run condition. CI runs one engine per job, so each `check:gallery --report <file>`
// run writes its matched counts here, and scripts/check-gallery-stale.mjs merges the reports and
// judges the union with `staleFailures`, the same function a single full local run uses. An engine
// may be split over several runs by theme, so the union keeps which engine ran which theme.
//
// A report is `{ universe, engines, themes, everySection, conditions, exceptions, checkExceptions }`:
// `universe` is every engine and theme the script knows, the rest is what this run covered, and the
// two lists are the loaded entries with their `matched` counts.

/** The entry without its count, so two reports can be checked for being about the same list. */
function identity(entry) {
  const { matched: _matched, ...rest } = entry;
  return JSON.stringify(rest);
}

function union(lists) {
  return [...new Set(lists.flat())];
}

function mergeEntries(reports, field) {
  const [first, ...others] = reports;
  const merged = first[field].map((entry) => ({ ...entry }));
  for (const report of others) {
    const entries = report[field];
    const same =
      entries.length === merged.length &&
      entries.every((entry, index) => identity(entry) === identity(merged[index]));
    if (!same) {
      throw new Error(
        `the reports disagree about ${field}; they were not made from the same checkout`
      );
    }
    for (const [index, entry] of entries.entries()) merged[index].matched += entry.matched;
  }
  return merged;
}

/** The `<engine> <theme>` pairs a report covers: a merged report's `runs`, else every pair. */
function runsOf(report) {
  return (
    report.runs ??
    report.engines.flatMap((engine) => report.themes.map((theme) => `${engine} ${theme}`))
  );
}

/**
 * One report that covers what `reports` cover together, with each entry's `matched` summed.
 * Throws when there are no reports or they were made against different exception lists.
 */
export function mergeReports(reports) {
  if (reports.length === 0) throw new Error('there are no reports to merge');
  return {
    universe: reports[0].universe,
    engines: union(reports.map((report) => report.engines)),
    themes: union(reports.map((report) => report.themes)),
    runs: union(reports.map(runsOf)),
    everySection: reports.every((report) => report.everySection),
    conditions: union(reports.map((report) => report.conditions)),
    exceptions: mergeEntries(reports, 'exceptions'),
    checkExceptions: mergeEntries(reports, 'checkExceptions'),
  };
}

/** What `report` leaves out of a run of every engine, theme and section; empty when complete. */
export function coverageGaps(report) {
  const { universe } = report;
  const gaps = [];
  for (const engine of universe.engines) {
    if (!report.engines.includes(engine)) gaps.push(`engine ${engine}`);
  }
  for (const theme of universe.themes) {
    if (!report.themes.includes(theme)) gaps.push(`theme ${theme}`);
  }
  const runs = new Set(runsOf(report));
  for (const engine of report.engines) {
    for (const theme of universe.themes) {
      if (report.themes.includes(theme) && !runs.has(`${engine} ${theme}`)) {
        gaps.push(`theme ${theme} in ${engine}`);
      }
    }
  }
  if (!report.everySection) gaps.push('some sections');
  return gaps;
}

/** The `FAIL stale exception` lines for the entries `report` can judge and that matched nothing. */
export function staleFailures(report) {
  const failures = [];
  const full = coverageGaps(report).length === 0;
  const everyEngine = report.universe.engines.every((engine) => report.engines.includes(engine));
  if (full) {
    for (const entry of report.exceptions.filter((candidate) => candidate.matched === 0)) {
      failures.push(
        `FAIL stale exception: ${JSON.stringify({ rule: entry.rule, section: entry.section, themes: entry.themes, target: entry.target })} matched nothing; remove it from scripts/gallery-axe-exceptions.json`
      );
    }
  }
  if (report.everySection && report.themes.includes('light')) {
    const judged = (entry) =>
      entry.when === undefined ? everyEngine : report.conditions.includes(entry.when);
    for (const entry of report.checkExceptions.filter(
      (candidate) => candidate.matched === 0 && judged(candidate)
    )) {
      const owner =
        entry.issue !== undefined
          ? `issue #${entry.issue}`
          : entry.wcag === undefined
            ? 'own rule'
            : `wcag ${entry.wcag}`;
      failures.push(
        `FAIL stale exception: ${JSON.stringify({ check: entry.check, section: entry.section, target: entry.target, when: entry.when })} (${owner}) matched nothing; remove it from scripts/gallery-check-exceptions.json`
      );
    }
  }
  return failures;
}
