#!/usr/bin/env node
// Scaffold a StateBloom app from this checkout's built packages: `pnpm create:local <dir>`, with
// `--minimal` for the project of three small components.
//
// The command Getting Started's "Today, from a checkout" block prints for the scaffold step, while no
// StateBloom package is on a registry. Run `pnpm build` first. The new project is complete except
// for its install: `cd <dir>`, `pnpm install`, then `npm run verify` or `npm run dev`. The packed
// tarballs the project points at stay in `.cache/local-packs/` in this checkout, which git ignores;
// the project reads them again on every install, so keep them for as long as the project lives.
// `scripts/lib/create-local.mjs` has the steps and why they are shaped this way, and the smoke
// (`pnpm check:create-statebloom-smoke`) runs the same function.
// Exit: 0 once the project is written; 1 with the reason otherwise (no directory, a directory that
// is not empty, a package that is not built).
import { isAbsolute, join, resolve } from 'node:path';
import { assertBuilt, createLocalProject, repoRoot } from './lib/create-local.mjs';

const USAGE = 'Usage: pnpm create:local [--minimal] <directory>\n';
const TARBALL_DIR = join(repoRoot, '.cache/local-packs');

async function main() {
  const args = process.argv.slice(2);
  const [directory, ...rest] = args.filter((arg) => arg !== '--minimal');
  if (directory === undefined || directory.startsWith('-') || rest.length > 0) {
    process.stderr.write(USAGE);
    process.exitCode = 1;
    return;
  }
  // `pnpm run` starts this script in the repository root; the directory is relative to where the
  // reader typed the command, which is that root too.
  const projectDir = isAbsolute(directory) ? directory : resolve(process.cwd(), directory);
  await assertBuilt();
  await createLocalProject(projectDir, TARBALL_DIR, { minimal: args.includes('--minimal') });
  console.log(`\nNext: cd ${directory} && pnpm install && npm run verify`);
}

main().catch((error) => {
  console.error(`create:local failed: ${error instanceof Error ? error.message : error}`);
  process.exitCode = 1;
});
