#!/usr/bin/env node
// The committed accessibility conformance report (packages/ui/conformance/report/) is what the conformance
// records say: `pnpm run conformance:report` would write the same two files.
//
// While a component changed after its last review, no report can be generated and the committed one is that of
// an earlier state. This is said and does not fail, for the reason stale records do not
// (conformance-records.mjs), and neither does having no report yet. `pnpm release` refuses in both cases
// (`reportFindings` in scripts/conformance/report.mjs); `--release true` asks the same here.
//
// Usage: node scripts/statebloom-guards/conformance-report.mjs [--root <dir>] [--release true]
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { readEvidence } from '../conformance/evidence.mjs';
import { renderReport } from '../conformance/report-html.mjs';
import {
  buildReport,
  readReport,
  REPORT_COMMAND,
  REPORT_HTML,
  reportFindings,
} from '../conformance/report.mjs';
import { parseOptions, rootFrom, runGuard, UsageError } from './lib.mjs';

await runGuard('conformance-report', () => {
  const options = parseOptions(process.argv.slice(2), ['release', 'root']);
  if (![undefined, 'true'].includes(options.release)) {
    throw new UsageError('--release takes true');
  }
  const root = rootFrom(options);
  const committed = readReport(root);
  if (committed === null && options.release === undefined) {
    console.log('OK conformance-report: there is no report yet.');
    return 0;
  }
  const evidence = readEvidence(root);
  const findings = reportFindings(root, evidence);
  if (committed !== null) {
    const path = join(root, REPORT_HTML);
    if (!existsSync(path) || readFileSync(path, 'utf8') !== renderReport(committed.text)) {
      findings.push(`${REPORT_HTML} is not its source rendered; run ${REPORT_COMMAND}`);
    } else if (
      options.release === undefined &&
      buildReport(root, evidence, committed.email ?? '').problems.length > 0
    ) {
      console.log(
        `OK conformance-report: the report of ${committed.version} is older than the components, and ${findings.length} finding(s) keep a new one from being generated (--release true lists them).`
      );
      return 0;
    }
  }
  if (findings.length === 0) {
    console.log(`OK conformance-report: the report of ${committed?.version} is current.`);
    return 0;
  }
  for (const finding of findings) console.error(finding);
  console.error(`FAIL conformance-report: ${findings.length} finding(s).`);
  return 1;
});
