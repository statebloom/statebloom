// The report (report.mjs) through OpenACR's own code: its validator and its HTML template that needs no
// other file. The package's command is not used, because it exits 0 for an invalid file and finds its
// templates only from its own directory.
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';
import { CATALOG } from './report.mjs';

const MANIFEST = createRequire(import.meta.url).resolve('@openacr/openacr/package.json');
const openacr = createRequire(MANIFEST);
const TEMPLATE = 'templates/openacr-simple-html-0.1.0.handlebars';

/** In the catalog, and no criterion of WCAG 2.2. */
const REMOVED = '4.1.1';

const read = (file) => readFileSync(join(dirname(MANIFEST), file), 'utf8');

/** The HTML of the report `source`, the text of an OpenACR file. Throws when it is not valid. */
export function renderReport(source) {
  const yaml = openacr('js-yaml');
  const report = yaml.load(source);
  const catalog = yaml.load(read(`catalog/${CATALOG}.yaml`));
  const checks = [
    openacr('./dist/validateOpenACR.js').validateOpenACR(report, 'openacr-0.1.0.json'),
    openacr('./dist/validateOpenACRCatalogValues.js').validateOpenACRCatalogValues(report, catalog),
  ];
  const invalid = checks.find(({ result }) => !result);
  if (invalid !== undefined) throw new Error(`OpenACR refuses the report. ${invalid.message}`);
  // The validator accepts a report that leaves a criterion out.
  for (const { criteria, id, short_label: level } of catalog.chapters) {
    if (level === 'AAA') continue;
    const answered = new Set(report.chapters[id].criteria.map(({ num }) => num));
    const absent = criteria.filter((item) => item.id !== REMOVED && !answered.has(item.id));
    if (absent.length > 0) {
      throw new Error(`The report has no answer for ${absent.map((item) => item.id).join(', ')}`);
    }
  }
  return openacr('./dist/createOutput.js').createOutput(report, catalog, 'html', read(TEMPLATE));
}
