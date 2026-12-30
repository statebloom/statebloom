#!/usr/bin/env node
// Lifecycle steps the published packages run from their own directory (the working directory is
// the package; pnpm sets it for every lifecycle script):
//
//   stamp-web-types  (`prepack` of @statebloom/view and @statebloom/ui) sets the top-level
//                    `version` of the file the manifest's `web-types` field names to the
//                    manifest's own `version`, so a `changeset version` bump reaches the packed
//                    artifact without a hand edit. Writes only when the version differs; the
//                    rewritten file is the one to commit after a version bump.
//   require-docs     (`prepublishOnly` of each package that bundles generated docs) fails when a
//                    generated file the package ships (`API.md`, `help-exports.json`) is missing or
//                    empty. They are gitignored, and a pack skips a missing `files` entry silently,
//                    so without this a publish from a tree that never generated them ships without.
//
// Usage: `node ../../scripts/package-lifecycle.mjs <stamp-web-types|require-docs>`.
// Exit: 0 on success, 1 when the step fails (the message names the remedy), 2 on a usage error.
import { readFileSync, statSync, writeFileSync } from 'node:fs';
import { dirname, join, relative, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseCliArgsOrExit } from './lib/cli-args.mjs';
import { GENERATE_DOCS_COMMAND } from './lib/generated.mjs';
import { generatedDocsFor, stampWebTypesVersion } from './lib/publish.mjs';

const repoRoot = join(dirname(fileURLToPath(import.meta.url)), '..');

const USAGE =
  'Usage: node ../../scripts/package-lifecycle.mjs <stamp-web-types|require-docs>\n' +
  "Run from a package directory, as that package's prepack or prepublishOnly script.";

function stampWebTypes(packageDir) {
  const manifest = JSON.parse(readFileSync(join(packageDir, 'package.json'), 'utf8'));
  const declared = manifest['web-types'];
  if (typeof declared !== 'string') {
    throw new Error(`${manifest.name} has no "web-types" field, so there is nothing to stamp.`);
  }
  const file = join(packageDir, declared);
  const text = readFileSync(file, 'utf8');
  const stamped = stampWebTypesVersion(text, manifest.version);
  if (stamped === text) return;
  writeFileSync(file, stamped, 'utf8');
  console.log(`[stamp-web-types] ${manifest.name}: ${declared} version set to ${manifest.version}`);
}

function requireDocs(packageDir) {
  const manifest = JSON.parse(readFileSync(join(packageDir, 'package.json'), 'utf8'));
  const dir = relative(repoRoot, packageDir).split(sep).join('/');
  const required = generatedDocsFor(dir);
  if (required.length === 0) {
    throw new Error(
      `${manifest.name} (${dir}) bundles no generated docs; remove its require-docs step.`
    );
  }
  const missing = required.filter((file) => {
    try {
      return statSync(join(packageDir, file)).size === 0;
    } catch {
      return true;
    }
  });
  if (missing.length > 0) {
    throw new Error(
      `${manifest.name} would publish without ${missing.join(', ')}. Generate the docs from the ` +
        `repository root first: ${GENERATE_DOCS_COMMAND}`
    );
  }
}

const STEPS = { 'stamp-web-types': stampWebTypes, 'require-docs': requireDocs };

const { positionals } = parseCliArgsOrExit(
  {},
  { allowPositionals: true, maxPositionals: 1, usage: USAGE }
);
const stepName = positionals[0];
const step = stepName !== undefined && Object.hasOwn(STEPS, stepName) ? STEPS[stepName] : undefined;
if (step === undefined) {
  console.error(`Unknown or missing step ${JSON.stringify(stepName ?? null)}.\n${USAGE}`);
  process.exit(2);
}
try {
  step(process.cwd());
} catch (error) {
  console.error(`[package-lifecycle] ${error instanceof Error ? error.message : error}`);
  process.exitCode = 1;
}
