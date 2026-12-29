#!/usr/bin/env node
// Writes the accessibility conformance report of a release from the conformance records:
//
//   pnpm run conformance:report --contact <address>   the first time
//   pnpm run conformance:report                       with the contact of the report there is
//
// It writes openacr.yaml, the source, and openacr.html in packages/ui/conformance/report/. report.mjs has the
// rules. It writes nothing and exits 1 while a level A or AA criterion has no current evidence, and names
// each one. OpenACR requires a contact address.
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { parseOptions, rootFrom, runGuard, UsageError } from '../statebloom-guards/lib.mjs';
import { readEvidence } from './evidence.mjs';
import { renderReport } from './report-html.mjs';
import {
  buildReport,
  readReport,
  REPORT_DIR,
  REPORT_HTML,
  REPORT_SOURCE,
  reportSource,
} from './report.mjs';

await runGuard('conformance-report', () => {
  const options = parseOptions(process.argv.slice(2), ['contact', 'root']);
  const root = rootFrom(options);
  const email = options.contact ?? readReport(root)?.email;
  if (email === undefined) throw new UsageError('--contact needs the address the report names');
  const { problems, report } = buildReport(root, readEvidence(root), email);
  if (problems.length > 0) {
    for (const problem of problems) console.error(problem);
    console.error(`FAIL conformance-report: ${problems.length} problem(s); nothing was written.`);
    return 1;
  }
  const source = reportSource(report);
  const html = renderReport(source);
  mkdirSync(join(root, REPORT_DIR), { recursive: true });
  writeFileSync(join(root, REPORT_SOURCE), source);
  writeFileSync(join(root, REPORT_HTML), html);
  console.log(`OK conformance-report: wrote ${REPORT_SOURCE} and ${REPORT_HTML}.`);
  return 0;
});
