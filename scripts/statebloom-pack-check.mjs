#!/usr/bin/env node
// StateBloom publish-integrity pack-check, the pre-publish gate (`pnpm release` runs it before it
// publishes). For every package in `PUBLIC_PACKAGES` (scripts/lib/statebloom-publish.mjs):
//   0. regenerates the docs the packages bundle (`generateDocs`: `npm ci` in `site/` when its
//      dependencies are missing, then `gen:api` and `gen:counts`), so `API.md` and
//      `help-exports.json` are never a hidden prerequisite,
//   1. runs each package's `clean-dist`, so a tarball only carries output its own pack built,
//   2. `pnpm pack`s it into an OS scratch dir (never the repo tree), in `PUBLIC_PACKAGES` order;
//      the pack runs the package's `prepack`, which builds it exactly as a publish does,
//   3. runs `publint` on every tarball,
//   4. runs `attw --profile esm-only` on every tarball that declares types (`declaresTypes`),
//   5. for `DOCS_BUNDLE_PACKAGES`, asserts a non-empty README.md and API.md (`verifyDocsBundled`),
//   6. for `CEM_BUNDLE_PACKAGES`, asserts a valid, non-vacuous custom-elements.json
//      (`verifyCemBundled`) and a web-types.json that matches it (`verifyWebTypesBundled`),
//   7. checks every tarball against the payload policy (`verifyPayloadPolicy`),
//   8. installs every tarball into a fresh `type: module` project and imports real exports,
//   9. scaffolds a project with the installed `create-statebloom` bin and compares it with the
//      template (`scaffoldFromTarball`).
//
// Usage: `pnpm run pack:check` (`node scripts/statebloom-pack-check.mjs`), from the repository root;
// nothing has to be generated first. To regenerate the docs alone:
// `node scripts/check-statebloom-generated.mjs --write`. On demand only. Needs network access to
// the registry. Exit: 0 when every step passes and the scratch directory is removed; 1 on the first
// failure, which is named, with the scratch directory kept. Both end with a greppable
// `{"verdict": ...}` line.
//
// Rules:
//   - `pnpm pack`, not `npm pack`: only pnpm rewrites the `workspace:*` internal deps to installable
//     pinned versions.
//   - `attw --profile esm-only`: the packages are ESM-only with subpath `exports` by design, and the
//     default profile fails them by construction.
//   - Install the closure together: the kernel alone cannot resolve its unpublished
//     `@statebloom/*` deps, so npm satisfies them from the sibling tarballs.
//   - The install honours the workspace's release-age cooldown (`minimumReleaseAge` in
//     `pnpm-workspace.yaml`) through `npm install --before` (`readPackCheckInstall`): a registry
//     version younger than the cooldown is never installed, and the install fails when a range has
//     nothing older.
import { spawnSync } from 'node:child_process';
import { readdirSync, statSync } from 'node:fs';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { sweepPreservedScratchDirs } from './lib/scratch-dir-retention.mjs';
import { GENERATE_DOCS_COMMAND, generateDocs } from './lib/statebloom-generated.mjs';
import {
  declaresTypes,
  missingTarballFiles,
  PUBLIC_PACKAGES,
  readPackCheckInstall,
  scaffoldDifferences,
} from './lib/statebloom-publish.mjs';

const __filename = fileURLToPath(import.meta.url);
const __dirname = dirname(__filename);
const repoRoot = join(__dirname, '..');

// Packages that bundle docs: each has a README and a generated API reference
// (`site/scripts/gen-api-reference.mjs`'s `PACKAGES` list).
const DOCS_BUNDLE_PACKAGES = [
  '@statebloom/view',
  '@statebloom/store',
  '@statebloom/boundaries',
  '@statebloom/core',
  '@statebloom/observe',
];

// Files each `DOCS_BUNDLE_PACKAGES` tarball must carry, non-empty, at its root.
const DOCS_BUNDLE_FILES = ['README.md', 'API.md'];

// Per-package docs a tarball must also carry, non-empty, at its root. `@statebloom/view` ships
// `AGENT_GUIDE.md` (`packages/view/AGENT_GUIDE.md`, maintained by hand; no generator writes it) so
// an adopter's coding agent has a version-matched guide in `node_modules`, the StateBloom skill
// (`skills/statebloom/SKILL.md`, `packages/view/skills/statebloom/SKILL.md`, written by hand except
// its `generated:` regions, which `pnpm gen:docs` stamps), and `help-exports.json` (written by
// site/scripts/gen-api-reference.mjs), the export index its
// `statebloom-help` command reads offline. Not part of the global
// `DOCS_BUNDLE_FILES`, because no other package ships one.
const PACKAGE_EXTRA_DOCS = {
  '@statebloom/view': ['AGENT_GUIDE.md', 'skills/statebloom/SKILL.md', 'help-exports.json'],
};

// The two packages that register custom elements each ship a Custom Elements
// Manifest (`packages/{view,ui}/custom-elements.json`, committed and generated from the element
// sources by scripts/gen-element-manifests.mjs) advertised via package.json's `customElements` field.
// The check reads the packed payload rather
// than inspecting `files:`, using the same tarball-contents mechanism `verifyDocsBundled` below
// uses for README.md/API.md.
const CEM_BUNDLE_PACKAGES = ['@statebloom/view', '@statebloom/ui'];
const CEM_BUNDLE_FILE = 'custom-elements.json';

// The same two packages also ship `web-types.json`, the adopter-facing artifact derived from the
// manifest above (`packages/{view,ui}/web-types.json`, also committed and generated by the same script, apart
// from its `version`, which `prepack` stamps) and advertised via package.json's `web-types`
// field, which is what makes a JetBrains IDE pick it up with no configuration on the adopter's
// side. The check runs against the packed payload, not workspace source resolution, so both files
// are read back out of the tarball and nothing is compared against `packages/`.
const WEB_TYPES_BUNDLE_FILE = 'web-types.json';

// The `prepack` step that sets web-types.json's `version` from package.json at pack time.
const STAMP_WEB_TYPES_STEP = 'node ../../scripts/statebloom-package-lifecycle.mjs stamp-web-types';

// Both manifests are written from the element sources, so the remedy is the one generator command.
const CEM_REGENERATE_HINT =
  'custom-elements.json and web-types.json are generated from the element sources: run ' +
  '`node scripts/check-statebloom-generated.mjs --write`, commit the result, and rerun ' +
  '`pnpm run pack:check`.';

/**
 * Verify each `CEM_BUNDLE_PACKAGES` tarball contains its Custom Elements Manifest, that the file is
 * well-formed JSON (not merely present), and that it describes at least one custom element. A
 * present-but-empty manifest would pass a bare existence check while documenting nothing.
 */
function verifyCemBundled(tarballPaths) {
  for (const name of CEM_BUNDLE_PACKAGES) {
    console.log(`\n[cem-bundle] ${name}`);
    const tarballPath = tarballPaths[name];
    const listing = runRead('tar', ['-tzf', tarballPath], repoRoot);
    const entries = new Set(
      listing
        .split('\n')
        .map((line) => line.trim())
        .filter(Boolean)
    );

    const entryPath = `package/${CEM_BUNDLE_FILE}`;
    if (!entries.has(entryPath)) {
      throw new Error(`${name} tarball is missing ${entryPath}. ${CEM_REGENERATE_HINT}`);
    }
    const content = runRead('tar', ['-xzf', tarballPath, '--to-stdout', entryPath], repoRoot);
    if (content.trim().length === 0) {
      throw new Error(`${name} tarball's ${entryPath} is present but empty.`);
    }
    let manifest;
    try {
      manifest = JSON.parse(content);
    } catch (error) {
      throw new Error(`${name} tarball's ${entryPath} is not valid JSON: ${error.message}`);
    }
    const elementCount = (manifest.modules ?? []).reduce(
      (n, m) => n + (m.declarations?.length ?? 0),
      0
    );
    if (elementCount === 0) {
      throw new Error(
        `${name} tarball's ${entryPath} parses but describes zero custom elements — a present-but-` +
          'empty manifest is worse than a missing one (it looks authoritative while documenting nothing).'
      );
    }
    console.log(`   OK ${entryPath} (${content.length} bytes, ${elementCount} custom element(s))`);
  }
}

/**
 * Verify each `CEM_BUNDLE_PACKAGES` tarball also carries its derived web-types artifact, and that
 * the artifact agrees with the manifest packed beside it.
 *
 * A sibling of `verifyCemBundled` rather than part of it, for three reasons. (a) This script has
 * one function per concern (`publintTarballs`, `attwTarballs`, `verifyDocsBundled`,
 * `verifyCemBundled`), matching the numbered step list in its header; a new artifact is a new
 * step. (b) The remedies differ: a missing manifest means "restore the manifest";
 * a missing web-types.json can also mean the `files` array or the `web-types` package.json field
 * was not updated, and a coherence mismatch means the two hand-maintained files disagree. One combined check
 * would leave the failure message ambiguous about which of the three happened. (c) The coherence
 * check needs both files, so it re-extracts the manifest from the tarball itself. That keeps every
 * input to the assertion inside the packed payload; nothing here resolves through `packages/`.
 *
 * Four assertions, in order of what they rule out:
 *   1. the file is present, non-empty and valid JSON, and describes at least one element;
 *   2. the packed package.json's `web-types` field points at exactly this packed file. The field
 *      is the only reason an IDE opens the file, so a correct file the field misses is inert;
 *   3. its `name`/`version` match the packed package.json's. These are the schema's two required
 *      root fields and how an editor matches the file to the installed package. The `version` is
 *      not maintained by hand: the package's `prepack` stamps it from package.json
 *      (`scripts/statebloom-package-lifecycle.mjs stamp-web-types`), so a version bump needs no
 *      hand edit and a mismatch means that step is missing from the `prepack`;
 *   4. tag-for-tag and attribute-for-attribute agreement with the packed manifest. Presence alone
 *      would pass on a web-types file written before an element was added.
 */
function verifyWebTypesBundled(tarballPaths) {
  for (const name of CEM_BUNDLE_PACKAGES) {
    console.log(`\n[web-types-bundle] ${name}`);
    const tarballPath = tarballPaths[name];
    const listing = runRead('tar', ['-tzf', tarballPath], repoRoot);
    const entries = new Set(
      listing
        .split('\n')
        .map((line) => line.trim())
        .filter(Boolean)
    );

    const entryPath = `package/${WEB_TYPES_BUNDLE_FILE}`;
    if (!entries.has(entryPath)) {
      throw new Error(
        `${name} tarball is missing ${entryPath}. ${CEM_REGENERATE_HINT} ` +
          `Also check that ${WEB_TYPES_BUNDLE_FILE} is in the package's \`files\` array.`
      );
    }
    const content = runRead('tar', ['-xzf', tarballPath, '--to-stdout', entryPath], repoRoot);
    if (content.trim().length === 0) {
      throw new Error(`${name} tarball's ${entryPath} is present but empty.`);
    }
    let webTypes;
    try {
      webTypes = JSON.parse(content);
    } catch (error) {
      throw new Error(`${name} tarball's ${entryPath} is not valid JSON: ${error.message}`);
    }
    const elements = webTypes.contributions?.html?.elements ?? [];
    if (elements.length === 0) {
      throw new Error(
        `${name} tarball's ${entryPath} parses but contributes zero elements — an editor reads a ` +
          'present web-types file as authoritative and would complete nothing.'
      );
    }

    // (2)/(3): the packed manifest field and the packed identity, both read out of the tarball.
    const packedPkgJson = JSON.parse(
      runRead('tar', ['-xzf', tarballPath, '--to-stdout', 'package/package.json'], repoRoot)
    );
    const declaredPath = packedPkgJson['web-types'];
    if (declaredPath !== `./${WEB_TYPES_BUNDLE_FILE}`) {
      throw new Error(
        `${name} packs ${entryPath} but its package.json \`web-types\` field is ` +
          `${JSON.stringify(declaredPath)}, not "./${WEB_TYPES_BUNDLE_FILE}". Without that field an ` +
          'IDE never opens the file, so the artifact ships inert.'
      );
    }
    if (webTypes.name !== packedPkgJson.name) {
      throw new Error(
        `${name} tarball's ${entryPath} describes ${webTypes.name} but the packed package is ` +
          `${packedPkgJson.name}. ${CEM_REGENERATE_HINT}`
      );
    }
    if (webTypes.version !== packedPkgJson.version) {
      throw new Error(
        `${name} tarball's ${entryPath} has version ${webTypes.version} but the packed ` +
          `package is ${packedPkgJson.version}, so its pack did not stamp the version. Its ` +
          `package.json "prepack" must end with \`${STAMP_WEB_TYPES_STEP}\`; ` +
          `\`pnpm --filter ${name} run prepack\` then stamps it.`
      );
    }

    // (4): agreement with the manifest packed beside it, re-read from this same tarball.
    const manifest = JSON.parse(
      runRead('tar', ['-xzf', tarballPath, '--to-stdout', `package/${CEM_BUNDLE_FILE}`], repoRoot)
    );
    const manifestAttributes = new Map();
    for (const module of manifest.modules ?? []) {
      for (const declaration of module.declarations ?? []) {
        if (declaration.customElement !== true) continue;
        manifestAttributes.set(
          declaration.tagName,
          (declaration.attributes ?? []).map((attribute) => attribute.name).sort()
        );
      }
    }
    const webTypesAttributes = new Map(
      elements.map((element) => [
        element.name,
        (element.attributes ?? []).map((attribute) => attribute.name).sort(),
      ])
    );

    const manifestTags = [...manifestAttributes.keys()].sort();
    const webTypesTags = [...webTypesAttributes.keys()].sort();
    if (manifestTags.join(',') !== webTypesTags.join(',')) {
      throw new Error(
        `${name}: packed ${entryPath} and ${CEM_BUNDLE_FILE} disagree on which elements exist.\n` +
          `  manifest:  ${manifestTags.join(', ')}\n` +
          `  web-types: ${webTypesTags.join(', ')}\n` +
          CEM_REGENERATE_HINT
      );
    }
    for (const tag of manifestTags) {
      const fromManifest = manifestAttributes.get(tag).join(',');
      const fromWebTypes = webTypesAttributes.get(tag).join(',');
      if (fromManifest !== fromWebTypes) {
        throw new Error(
          `${name}: packed ${entryPath} and ${CEM_BUNDLE_FILE} disagree on <${tag}>'s attributes.\n` +
            `  manifest:  [${fromManifest}]\n` +
            `  web-types: [${fromWebTypes}]\n` +
            CEM_REGENERATE_HINT
        );
      }
    }

    const attributeCount = [...webTypesAttributes.values()].reduce((n, list) => n + list.length, 0);
    console.log(
      `   OK ${entryPath} (${content.length} bytes, ${elements.length} element(s), ` +
        `${attributeCount} attribute(s), coherent with ${CEM_BUNDLE_FILE})`
    );
  }
}

/** Run a command, streaming its output live; throw on non-zero exit. */
function runInherit(cmd, args, cwd) {
  const result = spawnSync(cmd, args, { cwd, stdio: 'inherit' });
  if (result.error) throw result.error;
  if (result.status !== 0) {
    throw new Error(`${cmd} ${args.join(' ')} (cwd=${cwd}) exited with code ${result.status}`);
  }
}

/**
 * Run a command and return its stdout without printing it; throw on non-zero exit. For reading a
 * tarball entry: printing a packed README or API.md would put documentation text in the log, and a
 * line of it shaped like a compiler error trips the runner's TypeScript problem matcher.
 */
function runRead(cmd, args, cwd) {
  const result = spawnSync(cmd, args, { cwd, encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 });
  if (result.stderr) process.stderr.write(result.stderr);
  if (result.error) throw result.error;
  if (result.status !== 0) {
    throw new Error(`${cmd} ${args.join(' ')} (cwd=${cwd}) exited with code ${result.status}`);
  }
  return result.stdout ?? '';
}

/** Run a command, capturing stdout (still printing it); throw on non-zero exit. */
function runCapture(cmd, args, cwd) {
  const result = spawnSync(cmd, args, { cwd, encoding: 'utf8' });
  if (result.stdout) process.stdout.write(result.stdout);
  if (result.stderr) process.stderr.write(result.stderr);
  if (result.error) throw result.error;
  if (result.status !== 0) {
    throw new Error(`${cmd} ${args.join(' ')} (cwd=${cwd}) exited with code ${result.status}`);
  }
  return result.stdout ?? '';
}

/**
 * Remove every package's build output first. Each pack then builds its package through the
 * package's own `prepack`, so a tarball without fresh output (a `prepack` that stopped building)
 * fails publint and attw here instead of shipping output left over from an earlier build.
 */
function cleanPackages(names = PUBLIC_PACKAGES) {
  for (const name of names) {
    console.log(`\n[clean] ${name}`);
    runInherit('pnpm', ['--filter', name, 'run', 'clean-dist'], repoRoot);
  }
}

/** `pnpm pack` each package in build order; each pack's `prepack` builds that package. */
function packPackages(tarballDir, names = PUBLIC_PACKAGES) {
  const tarballPaths = {};
  for (const name of names) {
    console.log(`\n[pack] ${name}`);
    const output = runCapture(
      'pnpm',
      ['--filter', name, 'pack', '--pack-destination', tarballDir],
      repoRoot
    );
    const lines = output
      .trim()
      .split('\n')
      .filter((line) => line.trim().length > 0);
    const tarballPath = lines.at(-1)?.trim();
    if (!tarballPath || !tarballPath.endsWith('.tgz')) {
      throw new Error(`could not parse tarball path for ${name} from pnpm pack output:\n${output}`);
    }
    tarballPaths[name] = tarballPath;
  }
  return tarballPaths;
}

/** Read the package.json packed into a tarball. */
function packedManifest(tarballPath) {
  return JSON.parse(
    runRead('tar', ['-xzf', tarballPath, '--to-stdout', 'package/package.json'], repoRoot)
  );
}

/** publint each tarball; non-zero exit (error-level packaging problem) fails the whole gate. */
function publintTarballs(tarballPaths) {
  for (const name of PUBLIC_PACKAGES) {
    console.log(`\n[publint] ${name}`);
    // `publint run <tarball>` lints the packed artifact exactly as it will land on the registry.
    runInherit('pnpm', ['exec', 'publint', 'run', tarballPaths[name]], repoRoot);
  }
}

// `exports` maps include stylesheets (`./tokens.css`) alongside JS/types. attw drives TypeScript's own
// module resolution, which has no notion of a `.css` target, and no package.json shape makes it
// resolve (`./tokens.json` resolves on its own via `resolveJsonModule`). This is not a packaging
// defect: attw's CLI README documents `--exclude-entrypoints styles.css` as the way to scope the
// check away from non-JS asset exports.
// The JSX types (`./jsx/*`) have no JavaScript by design, which attw reports as unresolvable.
function assetEntrypoints({ exports = {} }) {
  return Object.entries(exports)
    .filter(([key, target]) => key.endsWith('.css') || (target.types && !target.default))
    .map(([key]) => key.slice('./'.length));
}

/**
 * attw each tarball under the ESM-only profile; any wrong-types finding fails the gate. A package
 * that declares no types (`create-statebloom`, a bin-only CLI) has nothing for attw to resolve and
 * is skipped by name in the log.
 */
function attwTarballs(tarballPaths) {
  for (const name of PUBLIC_PACKAGES) {
    const manifest = packedManifest(tarballPaths[name]);
    if (!declaresTypes(manifest)) {
      console.log(`\n[attw] ${name}: skipped, it declares no types`);
      continue;
    }
    console.log(`\n[attw] ${name} (--profile esm-only)`);
    const excludeEntrypoints = assetEntrypoints(manifest);
    // The tarball path must come before `--exclude-entrypoints`: it is a variadic option and
    // swallows whatever follows it, including the positional tarball argument. With the tarball
    // after it, attw fails with "Specifying a directory requires the --pack option".
    const args = ['exec', 'attw', '--profile', 'esm-only', tarballPaths[name]];
    if (excludeEntrypoints.length > 0) {
      args.push('--exclude-entrypoints', ...excludeEntrypoints);
    }
    runInherit('pnpm', args, repoRoot);
  }
}

/**
 * Verify each `DOCS_BUNDLE_PACKAGES` tarball contains the generated docs, not just that the site
 * can build them. `publint`/`attw` above check packaging/type correctness; neither looks at
 * documentation content, so this is a separate assertion, one function per concern like
 * `publintTarballs`/`attwTarballs`.
 *
 * Inspects the tarball's real contents via the `tar` binary (through `runRead`, no extra
 * dependency): `tar -tzf` lists entries, `tar -xzf --to-stdout` reads one entry's content to check
 * it is non-empty. Every file in a `pnpm pack` tarball lives under a `package/` prefix.
 *
 * `README.md` is committed source, always present. `API.md` and `help-exports.json` are generated
 * (gitignored) output of `site/scripts/gen-api-reference.mjs`. `main()` regenerates them through
 * `generateDocs` before the build, so this step can only miss them when generation itself broke,
 * and the error then names `GENERATE_DOCS_COMMAND`, the command that reproduces it.
 */
function verifyDocsBundled(tarballPaths) {
  for (const name of DOCS_BUNDLE_PACKAGES) {
    console.log(`\n[docs-bundle] ${name}`);
    const tarballPath = tarballPaths[name];
    const listing = runRead('tar', ['-tzf', tarballPath], repoRoot);
    const entries = new Set(
      listing
        .split('\n')
        .map((line) => line.trim())
        .filter(Boolean)
    );

    const required = [...DOCS_BUNDLE_FILES, ...(PACKAGE_EXTRA_DOCS[name] ?? [])];
    const missing = missingTarballFiles(entries, required);
    if (missing.length > 0) {
      const hint = missing.some((file) => file === 'API.md' || file === 'help-exports.json')
        ? ` Generate them: ${GENERATE_DOCS_COMMAND} ` +
          '(site/scripts/gen-api-reference.mjs writes packages/<pkg>/API.md and packages/view/help-exports.json).'
        : '';
      throw new Error(`${name} tarball is missing ${missing.join(', ')}.${hint}`);
    }
    for (const file of required) {
      const entryPath = `package/${file}`;
      const content = runRead('tar', ['-xzf', tarballPath, '--to-stdout', entryPath], repoRoot);
      if (content.trim().length === 0) {
        throw new Error(`${name} tarball's ${entryPath} is present but empty.`);
      }
      if (file === 'help-exports.json') {
        const parsed = JSON.parse(content);
        if (!Array.isArray(parsed.exports) || parsed.exports.length === 0) {
          throw new Error(`${name} tarball's ${entryPath} lists no exports.`);
        }
      }
      console.log(`   OK ${entryPath} (${content.length} bytes)`);
    }
  }
}

/**
 * Assert the tarball payload policy: what each package publishes is a deliberate choice.
 *
 * - Every package declares a `files` array. An absent field makes npm ship whatever is in the
 *   directory (`src/`, `tsconfig.json`, `vitest.config.ts`, `.turbo/` build cache).
 * - No compiled tests. Naming `dist` in `files` does not constrain what is inside `dist`, so an
 *   allowlist alone does not keep `dist/*.test.js` out; each package's `files` excludes them with
 *   `!` patterns. A shipped test file is importable and its `.d.ts` is visible to an adopter's
 *   tooling, so it would become part of the published surface, and the published surface is hard
 *   to take back.
 * - Neither `src/` nor `.d.ts.map`. Declaration maps point at `../src/*.ts`, so shipping them
 *   without `src/` leaves every map dangling; shipping neither is the smallest self-consistent
 *   option. Maps are still emitted for in-repo navigation and excluded from the published payload
 *   only, via `!` patterns in each package's `files`.
 *
 * The check lives here rather than in the `files` arrays alone because an allowlist cannot express
 * "and nothing test-shaped inside dist", and because the arrays sit in separate package.json files
 * that drift independently.
 */
function verifyPayloadPolicy(tarballPaths) {
  // Every rule is a predicate over the tarball's own entry list, so each one names what it rules
  // out rather than asserting a total file count that would churn on every legitimate addition.
  const FORBIDDEN = [
    {
      label: 'compiled tests',
      // create-statebloom's two templates ship their own scaffolded tests by design.
      test: (e) => /\.(test|spec)\./.test(e) && !/^package\/template(?:-app)?\//.test(e),
    },
    {
      label: 'declaration maps (they would dangle — src/ is not shipped)',
      test: (e) => e.endsWith('.d.ts.map'),
    },
    { label: 'TypeScript sources', test: (e) => e.startsWith('package/src/') },
    {
      label: 'build/tooling config',
      test: (e) => /^package\/(tsconfig[^/]*\.json|vitest\.config\.[cm]?ts)$/.test(e),
    },
    { label: 'build cache', test: (e) => e.startsWith('package/.turbo/') },
  ];

  for (const name of PUBLIC_PACKAGES) {
    console.log(`\n[payload-policy] ${name}`);
    const tarballPath = tarballPaths[name];
    const entries = runRead('tar', ['-tzf', tarballPath], repoRoot)
      .split('\n')
      .map((line) => line.trim())
      .filter(Boolean);

    // A rule set that inspected an empty listing would pass every assertion below for the wrong
    // reason, so an empty corpus fails, as the other gates do.
    if (entries.length === 0) {
      throw new Error(`${name} tarball listed zero entries — the payload rules checked nothing.`);
    }

    for (const rule of FORBIDDEN) {
      const hits = entries.filter((e) => rule.test(e));
      if (hits.length > 0) {
        throw new Error(
          `${name} tarball ships ${hits.length} ${rule.label} entr${hits.length === 1 ? 'y' : 'ies'}, ` +
            `which the payload policy forbids: ${hits.slice(0, 5).join(', ')}` +
            `${hits.length > 5 ? `, +${hits.length - 5} more` : ''}. ` +
            `Fix the "files" array in that package's package.json (the negative patterns ` +
            `"!dist/**/*.test.*" and "!dist/**/*.d.ts.map" are what exclude payload inside dist).`
        );
      }
    }

    // An absent files field cannot be read as a decision.
    const pkgJson = packedManifest(tarballPath);
    if (!Array.isArray(pkgJson.files) || pkgJson.files.length === 0) {
      throw new Error(
        `${name} declares no "files" array. Even a permissive one beats an absent field, because ` +
          `an absent field ships whatever is in the directory and cannot be read as a decision.`
      );
    }
    console.log(
      `   OK ${entries.length} entries, no forbidden payload, files[] declared (${pkgJson.files.length} patterns)`
    );
  }
}

/**
 * Full install + import smoke (delivery plan "Test C"): a fresh `type: module` project with every
 * `PUBLIC_PACKAGES` tarball as a direct `file:` dep, then a node ESM script that imports real
 * exports from every package with a JavaScript entry and exercises them. `create-statebloom` has no
 * entry to import; `scaffoldFromTarball` runs its installed bin instead. Proves every tarball
 * resolves and evaluates outside the pnpm workspace. Returns the project directory.
 */
async function closureImportSmoke(scratchRoot, tarballPaths) {
  const projectDir = join(scratchRoot, 'closure-consumer');
  await mkdir(projectDir, { recursive: true });

  const dependencies = {};
  for (const name of PUBLIC_PACKAGES) {
    dependencies[name] = `file:${tarballPaths[name]}`;
  }
  const consumerPkgJson = {
    name: 'statebloom-pack-check-consumer',
    version: '0.0.0',
    private: true,
    type: 'module',
    dependencies,
  };
  await writeFile(
    join(projectDir, 'package.json'),
    `${JSON.stringify(consumerPkgJson, null, 2)}\n`,
    'utf8'
  );

  const smokeSource = `import { signal } from '@statebloom/view';
import { stepCount } from '@statebloom/store';
// Proves a packed subpath, a SEPARATE package.json exports entry from the root import above, resolves
// both its ESM output and its TypeScript declarations from the real npm-installed tarball, not just
// from the workspace. Both entries hand out one signal implementation.
import { keyedMap, signal as subpathSignal } from '@statebloom/view/signals';
// Proves @statebloom/ui's own tarball resolves outside the workspace too, including its non-JS
// export (./styles.css) alongside its JS.
import { defineInput, INPUT_DEFAULT_TAG } from '@statebloom/ui';
import { parsePath } from '@statebloom/router';
import { installStatebloomDevtools, InspectorElement } from '@statebloom/devtools';
import { freshTag, settle } from '@statebloom/testing';
import { injectDefineViewHmr, statebloomDefineViewHmr } from '@statebloom/vite-hmr';
import lintPreset from 'statebloom-lint-preset/oxlint/preset.js';

const s = signal(1);
s.set(s.get() + 40);
const runtimeValue = s.get();
if (runtimeValue !== 41) {
  throw new Error(\`@statebloom/view signal produced \${runtimeValue}, expected 41\`);
}
if (typeof stepCount !== 'function') {
  throw new Error(\`@statebloom/store stepCount is \${typeof stepCount}, expected function\`);
}
if (typeof keyedMap !== 'function' || subpathSignal !== signal) {
  throw new Error(
    \`@statebloom/view/signals exported {keyedMap: \${typeof keyedMap}, signal: \${typeof subpathSignal}}, \` +
      \`expected a function and the signal of the root entry\`
  );
}
if (typeof defineInput !== 'function' || INPUT_DEFAULT_TAG !== 'sb-input') {
  throw new Error(
    \`@statebloom/ui exported {defineInput: \${typeof defineInput}, INPUT_DEFAULT_TAG: \${JSON.stringify(INPUT_DEFAULT_TAG)}}, \` +
      \`expected defineInput to be a function and INPUT_DEFAULT_TAG to be "sb-input"\`
  );
}
const parsed = parsePath('/a/b?x=1#h');
if (parsed.pathname !== '/a/b' || parsed.search !== '?x=1' || parsed.hash !== '#h') {
  throw new Error(\`@statebloom/router parsePath returned \${JSON.stringify(parsed)}\`);
}
if (typeof installStatebloomDevtools !== 'function' || typeof InspectorElement !== 'function') {
  throw new Error(
    \`@statebloom/devtools exported {installStatebloomDevtools: \${typeof installStatebloomDevtools}, \` +
      \`InspectorElement: \${typeof InspectorElement}}, expected both to be functions\`
  );
}
if (typeof freshTag !== 'function' || typeof settle !== 'function') {
  throw new Error(
    \`@statebloom/testing exported {freshTag: \${typeof freshTag}, settle: \${typeof settle}}, expected functions\`
  );
}
if (typeof statebloomDefineViewHmr !== 'function' || typeof injectDefineViewHmr !== 'function') {
  throw new Error(
    \`@statebloom/vite-hmr exported {statebloomDefineViewHmr: \${typeof statebloomDefineViewHmr}, \` +
      \`injectDefineViewHmr: \${typeof injectDefineViewHmr}}, expected both to be functions\`
  );
}
if (lintPreset?.rules?.['typescript/no-explicit-any'] !== 'warn') {
  throw new Error(\`statebloom-lint-preset's preset is \${JSON.stringify(lintPreset)}\`);
}
console.log(\`[smoke] @statebloom/view signal -> \${runtimeValue}\`);
console.log(\`[smoke] @statebloom/store stepCount -> \${typeof stepCount}\`);
console.log(
  \`[smoke] @statebloom/view/signals keyedMap/signal -> \${typeof keyedMap}/\${typeof subpathSignal}\`
);
console.log(
  \`[smoke] @statebloom/ui defineInput/INPUT_DEFAULT_TAG -> \${typeof defineInput}/\${INPUT_DEFAULT_TAG}\`
);
console.log(\`[smoke] @statebloom/router parsePath -> \${parsed.pathname}\`);
console.log('[smoke] @statebloom/devtools, @statebloom/testing, @statebloom/vite-hmr -> functions');
console.log('[smoke] statebloom-lint-preset/oxlint/preset.js -> rules');
`;
  await writeFile(join(projectDir, 'smoke.mjs'), smokeSource, 'utf8');

  const install = readPackCheckInstall(repoRoot);
  console.log(`\n[install] npm ${install.args.join(' ')} (all ${PUBLIC_PACKAGES.length} tarballs)`);
  // Transitive deps (lit-html, @floating-ui/dom, motion, pglite, kysely, zod, …) come from the
  // public registry, held to the workspace's release-age cooldown by `--before`.
  try {
    runInherit('npm', install.args, projectDir);
  } catch (error) {
    throw new Error(`${error.message}\n${install.hint}`);
  }

  console.log('\n[smoke] node smoke.mjs');
  runInherit('node', ['smoke.mjs'], projectDir);

  // The installed `statebloom-help` bin resolves a diagnostic code and an export offline from files
  // in the tarball: the code from the registry, the export from help-exports.json.
  console.log('\n[smoke] statebloom-help SB201 / signal');
  const bin = join(projectDir, 'node_modules', '.bin', 'statebloom-help');
  const codeAnswer = runCapture(bin, ['SB201'], projectDir);
  if (!codeAnswer.includes('/diagnostics/#bare-signal-read')) {
    throw new Error('statebloom-help SB201 did not print the bare-signal-read docs link.');
  }
  const exportAnswer = runCapture(bin, ['signal'], projectDir);
  if (!exportAnswer.includes('from @statebloom/view)')) {
    throw new Error('statebloom-help signal did not resolve the signal export.');
  }

  // The installed `statebloom-theme` bin writes a theme from the files in its own tarball.
  console.log('\n[smoke] statebloom-theme brand.json');
  const brand = { brand: { $type: 'color', $value: '#ffd500' } };
  await writeFile(join(projectDir, 'brand.json'), JSON.stringify(brand), 'utf8');
  const themeBin = join(projectDir, 'node_modules', '.bin', 'statebloom-theme');
  runInherit(themeBin, ['brand.json', '--accent', 'brand', '--out', 'brand.css'], projectDir);
  const theme = await readFile(join(projectDir, 'brand.css'), 'utf8');
  if (!theme.includes("[data-theme='dark-high-contrast']") || !theme.includes('@media print')) {
    throw new Error('statebloom-theme wrote no complete theme.');
  }
  return projectDir;
}

/** Every file under `root`, as root-relative paths with `/` separators. */
function listFiles(root) {
  return readdirSync(root, { recursive: true })
    .map(String)
    .filter((entry) => statSync(join(root, entry)).isFile())
    .map((entry) => entry.split(sep).join('/'));
}

/**
 * Scaffold both projects with the `create-statebloom` bin installed from its tarball (through the
 * `node_modules/.bin` link, as `npm create statebloom` runs it). The `--minimal` one must hold exactly
 * the files of the in-tree template, and the application every file of `template-app`. That proves the
 * tarball carries the compiled CLI and every template file, including the ones npm treats specially
 * (`_gitignore`, dot-directories).
 */
function scaffoldFromTarball(scratchRoot, projectDir) {
  const bin = join(projectDir, 'node_modules', '.bin', 'create-statebloom');
  const app = join(scratchRoot, 'scaffolded-app');
  console.log(`\n[scaffold] ${bin} ${app}`);
  runInherit(bin, [app], projectDir);
  const appFiles = new Set(listFiles(app));
  const absent = listFiles(join(repoRoot, 'packages/create-statebloom/template-app')).filter(
    (file) => !appFiles.has(file) && !file.endsWith('.DS_Store')
  );
  if (absent.length > 0) {
    throw new Error(
      `the application scaffolded from the create-statebloom tarball has no ${absent.join(', ')}.`
    );
  }

  const target = join(scratchRoot, 'scaffolded-minimal');
  console.log(`\n[scaffold] ${bin} --minimal ${target}`);
  runInherit(bin, ['--minimal', target], projectDir);
  const { missing, unexpected } = scaffoldDifferences(
    listFiles(join(repoRoot, 'packages/create-statebloom/template')),
    listFiles(target)
  );
  if (missing.length > 0 || unexpected.length > 0) {
    throw new Error(
      'the project scaffolded from the create-statebloom tarball differs from ' +
        'packages/create-statebloom/template.\n' +
        `  missing:    ${missing.join(', ') || '(none)'}\n` +
        `  unexpected: ${unexpected.join(', ') || '(none)'}\n` +
        'A missing file usually means the package.json "files" array or npm\'s packing rules ' +
        'dropped it.'
    );
  }
  console.log(`   OK ${listFiles(target).length} files, matching the template`);
}

const SCRATCH_PREFIX = 'statebloom-pack-check-';

async function main() {
  // Reclaim old preserved scratch dirs from earlier failed runs before creating this run's
  // own. See scratch-dir-retention.mjs for why this is count-based and scoped to this exact prefix.
  await sweepPreservedScratchDirs({ prefix: SCRATCH_PREFIX, root: tmpdir() });
  const scratchRoot = await mkdtemp(join(tmpdir(), SCRATCH_PREFIX));
  // Printed unconditionally, before anything can fail, so a broken run still says where to look.
  console.log(`[statebloom-pack-check] scratch root: ${scratchRoot}`);

  const tarballDir = join(scratchRoot, 'tarballs');
  await mkdir(tarballDir, { recursive: true });

  /** @type {string | null} */
  let failedStep = null;
  try {
    failedStep = 'generate-docs';
    generateDocs({ root: repoRoot });

    failedStep = 'clean';
    cleanPackages();

    failedStep = 'pack';
    const tarballPaths = packPackages(tarballDir);

    failedStep = 'publint';
    publintTarballs(tarballPaths);

    failedStep = 'attw';
    attwTarballs(tarballPaths);

    failedStep = 'docs-bundle';
    verifyDocsBundled(tarballPaths);

    failedStep = 'cem-bundle';
    verifyCemBundled(tarballPaths);

    failedStep = 'web-types-bundle';
    verifyWebTypesBundled(tarballPaths);

    failedStep = 'payload-policy';
    verifyPayloadPolicy(tarballPaths);

    failedStep = 'closure-import-smoke';
    const projectDir = await closureImportSmoke(scratchRoot, tarballPaths);

    failedStep = 'create-statebloom-scaffold';
    scaffoldFromTarball(scratchRoot, projectDir);

    failedStep = null;
    console.log(`\n[statebloom-pack-check] all steps passed — cleaning up ${scratchRoot}`);
    await rm(scratchRoot, { recursive: true, force: true });

    console.log(
      JSON.stringify({
        verdict: 'ok',
        failedStep: null,
        scratchRoot: null,
        packages: PUBLIC_PACKAGES,
        generatedAt: new Date().toISOString(),
      })
    );
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    console.error(`\n[statebloom-pack-check] FAILED at step "${failedStep}": ${message}`);
    console.error(
      `[statebloom-pack-check] scratch directory preserved for post-mortem: ${scratchRoot}`
    );
    console.log(
      JSON.stringify({
        verdict: 'failed',
        failedStep,
        scratchRoot,
        error: message,
        generatedAt: new Date().toISOString(),
      })
    );
    process.exitCode = 1;
  }
}

main().catch((error) => {
  console.error('[statebloom-pack-check] unhandled error:', error);
  process.exitCode = 1;
});
