// scripts/lib/statebloom-generated.mjs
//
// The StateBloom generated-artifact pipeline, shared by `scripts/check-statebloom-generated.mjs` (the
// regenerate-and-compare check), `scripts/statebloom-pack-check.mjs` (which regenerates the docs it
// bundles) and `scripts/gen-statebloom-counts.mjs` (which stamps counts into marked regions). The same
// file runs in the monorepo and in the exported repository, so it names no task runner.
//
// Two kinds of generated output, and the check treats them differently:
//   - COMMITTED (`site/public/llms.txt`, `packages/view/README.md`, the two StateBloom skill
//     copies): the file is in git and carries generated regions. Regenerating and finding a
//     difference means the committed copy is stale.
//   - GENERATED (`packages/*/API.md`, `packages/view/help-exports.json`, `site/src/pages/api/**`,
//     `site/src/pages/tutorial.md`): gitignored, never committed, so a fresh clone has none of them
//     and nothing in CI can be stale. Regenerating overwrites any local copy, and the check fails when
//     a generator did not produce one of them (including through `gen:api`'s own documentation
//     coverage and broken-link policy, which exits non-zero).
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative, sep } from 'node:path';

/** The command that regenerates every generated artifact; the one remedy every message names. */
export const GENERATE_DOCS_COMMAND = 'node scripts/check-statebloom-generated.mjs --write';

/** Tracked files that carry generated regions, relative to the repository root. */
export const COMMITTED_ARTIFACTS = [
  'site/public/llms.txt',
  'packages/view/README.md',
  'packages/view/skills/statebloom/SKILL.md',
  'packages/create-statebloom/template/.agents/skills/statebloom/SKILL.md',
];

/** Gitignored outputs of `gen:api`, relative to the repository root. */
export const GENERATED_ARTIFACTS = {
  dirs: ['site/src/pages/api'],
  files: [
    'packages/view/API.md',
    'packages/store/API.md',
    'packages/boundaries/API.md',
    'packages/core/API.md',
    'packages/observe/API.md',
    'packages/view/help-exports.json',
    'site/src/pages/tutorial.md',
  ],
};

function defaultRun(command, args, cwd) {
  const result = spawnSync(command, args, { cwd, stdio: 'inherit' });
  if (result.error) throw result.error;
  if (result.status !== 0) {
    throw new Error(
      `\`${command} ${args.join(' ')}\` (cwd=${cwd}) exited with code ${result.status}`
    );
  }
}

/**
 * Regenerate every generated artifact: `gen:api` then `gen:counts` in `site/`. `site/` is a
 * standalone npm project outside the pnpm workspace, so its dependencies are installed with
 * `npm ci` when they are missing; a missing `site/` or lockfile fails with what is missing instead
 * of a later, unrelated error. `npm ci` installs the lockfile as written, so the release-age
 * cooldown `pnpm-workspace.yaml` sets is checked on the lockfile first
 * (`scripts/check-site-lockfile-age.mjs`) and nothing is installed when a locked version is too
 * fresh.
 */
export function generateDocs({ root, run = defaultRun, exists = existsSync }) {
  const siteDir = join(root, 'site');
  if (!exists(join(siteDir, 'package.json'))) {
    throw new Error(
      `Cannot generate the docs: ${join(siteDir, 'package.json')} does not exist. ` +
        'Run this from a StateBloom repository root.'
    );
  }
  if (!exists(join(siteDir, 'node_modules', 'typescript', 'package.json'))) {
    if (!exists(join(siteDir, 'package-lock.json'))) {
      throw new Error(
        `Cannot install the docs generator's dependencies: ${join(siteDir, 'package-lock.json')} ` +
          'does not exist, so `npm ci` has nothing to install from.'
      );
    }
    console.log('[statebloom-generated] site/node_modules is missing; running `npm ci` in site/');
    run('node', [join(root, 'scripts', 'check-site-lockfile-age.mjs')], root);
    run('npm', ['ci'], siteDir);
  }
  run('npm', ['run', 'gen:api'], siteDir);
  run('npm', ['run', 'gen:counts'], siteDir);
}

// ── Marked regions ───────────────────────────────────────────────────────────

const regionPattern = (name) =>
  new RegExp(`(<!-- generated:${name} -->)[\\s\\S]*?(<!-- /generated:${name} -->)`, 'g');

/**
 * Replace the content of each `<!-- generated:NAME -->…<!-- /generated:NAME -->` region in `text`
 * with `values[NAME]`. A region named in `values` that `text` lacks throws, so a deleted marker
 * cannot silently stop a number from being stamped. Idempotent.
 */
export function stampRegions(text, values, label = 'text') {
  let out = text;
  for (const [name, value] of Object.entries(values)) {
    const pattern = regionPattern(name);
    if (!pattern.test(out)) {
      throw new Error(
        `${label} has no \`<!-- generated:${name} -->…<!-- /generated:${name} -->\` region to stamp.`
      );
    }
    out = out.replace(regionPattern(name), (_m, open, close) => `${open}${value}${close}`);
  }
  return out;
}

// ── Regenerate-and-compare ───────────────────────────────────────────────────

function digest(file) {
  return createHash('sha256').update(readFileSync(file)).digest('hex');
}

function* walk(dir) {
  if (!existsSync(dir)) return;
  for (const entry of readdirSync(dir)) {
    const full = join(dir, entry);
    if (statSync(full).isDirectory()) yield* walk(full);
    else yield full;
  }
}

function snapshot(root, files, dirs) {
  const map = new Map();
  for (const rel of files) {
    const full = join(root, rel);
    if (existsSync(full)) map.set(rel, digest(full));
  }
  for (const rel of dirs) {
    for (const full of walk(join(root, rel))) {
      map.set(relative(root, full).split(sep).join('/'), digest(full));
    }
  }
  return map;
}

/**
 * Snapshot the artifacts, run `generate`, snapshot again, and return what is stale as
 * `[{ path, reason }]` (empty when everything matches): a committed artifact whose content changed, or
 * any artifact regeneration did not produce. `generate` rewrites files in place, so a stale committed
 * file is left regenerated and shows up in `git diff`.
 */
export async function checkGenerated({
  root,
  generate,
  committed = COMMITTED_ARTIFACTS,
  generated = GENERATED_ARTIFACTS,
}) {
  const before = snapshot(root, [...committed, ...generated.files], generated.dirs);
  await generate();
  const after = snapshot(root, [...committed, ...generated.files], generated.dirs);

  const stale = [];
  for (const path of committed) {
    if (!after.has(path)) {
      stale.push({ path, reason: 'is missing, and regeneration did not produce it' });
    } else if (before.get(path) !== after.get(path)) {
      stale.push({
        path,
        reason: before.has(path)
          ? 'differs from its regenerated content (regenerated in place; commit the result)'
          : 'was missing (regenerated in place; commit the result)',
      });
    }
  }
  for (const path of generated.files) {
    if (!after.has(path)) stale.push({ path, reason: 'was not produced by regeneration' });
  }
  for (const dir of generated.dirs) {
    const produced = [...after.keys()].some((path) => path.startsWith(`${dir}/`));
    if (!produced) stale.push({ path: dir, reason: 'is empty after regeneration' });
  }
  return stale;
}
