#!/usr/bin/env node
// scripts/disclosure/check-imports.mjs — fail when code in this repository depends on something the
// repository does not declare or hold: a bare import no manifest declares, a relative import that
// leaves the repository, or a `workspace:`, `file:` or `link:` range that points outside it.
//
// Usage: node scripts/disclosure/check-imports.mjs [--files <list>] [--allow <tsv>] [--allow-stale] <dir>
//   (pnpm run check:imports runs it on the repository root)
//   --files  the files to check, one per line or NUL-separated; by default `git ls-files` when
//            <dir> is a work tree, else a walk of <dir> that skips node_modules, dist and .git
//   --allow  the accepted exceptions (default: <dir>/scripts/disclosure/imports-exceptions.tsv; absent
//            means none): `path<TAB>specifier<TAB>reason` rows. A row whose import no longer
//            fails is stale and fails the check. The pull request scan passes the base commit's
//            file, so a pull request cannot accept its own finding.
//   --allow-stale  a stale row is reported but does not fail (the pull request scan judges the
//            base's rows against the head, which may have removed the import)
// Exit: 0 clean; 1 findings; 2 bad usage, an unreadable manifest or no code file.
//
// A bare specifier in a code file (`.js`, `.ts` and their `c`/`m`/`x` forms, `.astro`, `.svelte`,
// `.vue`) passes when it is a Node builtin (`node:fs`, `fs`), a package or a subpath of one that a
// dependency field declares in the nearest package.json or one above it up to the repository root
// (the directories whose node_modules Node searches; a `@types/` package covers its module), a
// package this repository holds (any tracked package.json's `name`), a `#` import the nearest
// package.json maps under `imports`, or an `astro:` module where `astro` is declared. The scan reads
// `import … from`, `export … from` and side-effect `import` statements that start a line, and
// `import()` and `require()` calls, each with a literal specifier, across line breaks and comments;
// a statement inside a template string (a fixture's source) counts too.
//
// A file that ships is held to more, since a consumer installs the package and nothing around it.
// A package ships when it is not `private` or has a `files` list; a source file ships when it, or
// what the package's tsconfig.json compiles it to (`include`, `rootDir`, `outDir`), matches that
// list, and it is no test, fixture or test setup. A shipped file's bare import must be declared
// in its own package's `dependencies`, `peerDependencies` or `optionalDependencies` (a
// devDependency, a workspace package or a manifest above it does not count). A shipped file under
// a nested package.json (a scaffold template) belongs to the project that manifest describes and
// is checked against that manifest alone.
// Remedy: declare the dependency in the package.json nearest the file, or remove the import. An
// import that is right as it is (code a package writes for a consumer's project) gets a row in
// scripts/disclosure/imports-exceptions.tsv.

import { readFileSync } from 'node:fs';
import { isBuiltin } from 'node:module';
import { dirname, join, posix, resolve } from 'node:path';
import { blankComments } from '../lib/blank-js-comments.mjs';
import { parseCliArgs } from '../lib/cli-args.mjs';
import { isEntryPoint } from '../lib/entry-point.mjs';
import { runGuard, UsageError } from '../statebloom-guards/lib.mjs';
import { applyAllowlist, isInside, listFiles, readAllowlist } from './lib.mjs';

const USAGE =
  'usage: check-imports.mjs [--files <list>] [--allow <tsv>] [--allow-stale] <dir> (exit 0 clean, 1 findings, 2 usage)';
export const ALLOW_FILE = 'scripts/disclosure/imports-exceptions.tsv';
const CODE = /\.(?:[cm]?[jt]sx?|astro|svelte|vue)$/;
const MANIFEST = /(?:^|\/)package\.json$/;
// `import x from` and `export … from` statements starting a line (across lines), side-effect
// imports, and `import` and `require` calls, each with a quoted specifier.
const SPEC =
  /(?:^[ \t]*(?:import|export)\b[^;'"`]*?\bfrom[ \t]*|^[ \t]*import[ \t]*|\bimport\s*\(\s*|\brequire\s*\(\s*)(['"])([^'"\n]+)\1/gm;
const DEPENDENCY_FIELDS = [
  'dependencies',
  'devDependencies',
  'peerDependencies',
  'optionalDependencies',
];
const RUNTIME_FIELDS = ['dependencies', 'peerDependencies', 'optionalDependencies'];
const LOCAL_PROTOCOL = /^(workspace|file|link):(.*)$/;
// Test sources, fixtures and test setup: never in a tarball, whatever `files` says.
const TEST_FILE =
  /(?:^|\/)(?:__tests__|__fixtures__|test|tests)\/|\.(?:test|spec)\.[^/]+$|(?:^|\/)test-setup\.[^/]+$/;

/**
 * The literal specifiers `text` imports, as `{ spec, at }`, `at` the offset of the opening quote.
 * Read with the comments blanked, so one inside a statement does not hide it, and also as written:
 * in a markup file a `/*` in the page text is no comment, and blanking from it would hide an import.
 */
function specifiers(text) {
  const found = new Map();
  for (const source of [text, blankComments(text)]) {
    for (const match of source.matchAll(SPEC)) {
      found.set(match.index + match[0].length - match[2].length - 2, match[2]);
    }
  }
  return [...found].sort(([a], [b]) => a - b).map(([at, spec]) => ({ spec, at }));
}

/** The package a bare specifier names: `@scope/name` or `name`. */
export function packageOf(spec) {
  const parts = spec.split('/');
  return spec.startsWith('@') ? parts.slice(0, 2).join('/') : parts[0];
}

/** The `@types/` package that types `name` (`@types/scope__name` for a scoped one). */
const typesOf = (name) =>
  name.startsWith('@') ? `@types/${name.slice(1).replace('/', '__')}` : `@types/${name}`;

const lineOf = (text, index) => text.slice(0, index).split('\n').length;

/** The dependency names `pkg` declares in `fields`. */
const declaredIn = (pkg, fields) =>
  new Set(fields.flatMap((field) => Object.keys(pkg[field] ?? {})));

/** A package that is published: not `private`, or with a `files` list for its tarball. */
const isPublishable = (pkg) => pkg.private !== true || Array.isArray(pkg.files);

/**
 * An npm `files` or tsconfig `include` glob as a RegExp over package-relative paths. It matches
 * the path itself and, for a directory, everything under it.
 * @param {string} glob
 */
export function globPattern(glob) {
  let source = '';
  const text = glob.replace(/^\.?\//, '').replace(/\/$/, '');
  for (let i = 0; i < text.length; i += 1) {
    const c = text[i];
    if (c === '*' && text[i + 1] === '*') {
      const slash = text[i + 2] === '/';
      source += slash ? '(?:.*/)?' : '.*';
      i += slash ? 2 : 1;
    } else if (c === '*') source += '[^/]*';
    else if (c === '?') source += '[^/]';
    else source += c.replaceAll(/[.+^${}()|[\]\\]/g, String.raw`\$&`);
  }
  return new RegExp(`^${source}(?:/.*)?$`);
}

/** A tsconfig's text as JSON: tsconfig allows comments and trailing commas. */
function parseTsconfig(text) {
  try {
    return JSON.parse(text);
  } catch {
    return JSON.parse(
      text
        .replaceAll(/("(?:[^"\\]|\\.)*")|\/\/[^\n]*|\/\*[\s\S]*?\*\//g, '$1')
        .replaceAll(/,(\s*[}\]])/g, '$1')
    );
  }
}

/**
 * Whether a source file of the package at `manifestPath` ends up in its tarball: the file itself
 * matches `files`, or the package's tsconfig.json compiles it (`include`, `rootDir`) to an output
 * (`outDir`, `.ts` as `.js`) that matches `files`. No `files` list packs everything.
 * @returns {(rel: string) => boolean}  over root-relative paths
 */
function makePacker(manifestPath, pkg, files, read) {
  const dir = posix.dirname(manifestPath);
  const prefix = dir === '.' ? '' : `${dir}/`;
  if (!Array.isArray(pkg.files)) return (rel) => rel.startsWith(prefix);
  const include = pkg.files.filter((g) => !g.startsWith('!')).map(globPattern);
  const exclude = pkg.files.filter((g) => g.startsWith('!')).map((g) => globPattern(g.slice(1)));
  const packed = (path) =>
    include.some((re) => re.test(path)) && !exclude.some((re) => re.test(path));
  /** @type {(path: string) => string | null} */
  let compile = () => null;
  const tsconfigPath = `${prefix}tsconfig.json`;
  if (files.includes(tsconfigPath)) {
    const tsconfig = parseTsconfig(read(tsconfigPath));
    const { rootDir = '.', outDir } = tsconfig.compilerOptions ?? {};
    const sources = (tsconfig.include ?? ['**/*']).map(globPattern);
    if (outDir) {
      compile = (path) => {
        const fromRoot = posix.relative(posix.normalize(rootDir), path);
        if (fromRoot.startsWith('..') || !sources.some((re) => re.test(path))) return null;
        return posix.join(outDir, fromRoot).replace(/\.([cm]?)tsx?$/, '.$1js');
      };
    }
  }
  return (rel) => {
    if (!rel.startsWith(prefix)) return false;
    const path = rel.slice(prefix.length);
    const output = compile(path);
    return packed(path) || (output !== null && packed(output));
  };
}

/**
 * The findings of a tree given as root-relative paths and a reader.
 * @param {string} root      absolute root
 * @param {string[]} files   root-relative paths with `/` separators
 * @param {(rel: string) => string} read
 * @returns {{ path: string, key: string | null, text: string }[]}  `key` is the import specifier,
 *   null for a manifest finding (which no allowlist row accepts)
 */
export function checkFiles(root, files, read) {
  const findings = [];
  const manifests = new Map();
  for (const rel of files.filter((path) => MANIFEST.test(path))) {
    try {
      manifests.set(rel, JSON.parse(read(rel)));
    } catch (error) {
      throw new UsageError(`${rel} is not valid JSON: ${error.message}`);
    }
  }
  const repoPackages = new Set(
    [...manifests.values()].flatMap((pkg) => (typeof pkg.name === 'string' ? [pkg.name] : []))
  );

  for (const [rel, pkg] of manifests) {
    for (const field of DEPENDENCY_FIELDS) {
      for (const [name, range] of Object.entries(pkg[field] ?? {})) {
        const local = LOCAL_PROTOCOL.exec(String(range));
        if (!local) continue;
        const [, protocol, target] = local;
        if (protocol !== 'workspace' || /^[./]/.test(target)) {
          const path = resolve(root, dirname(rel), target);
          if (!isInside(root, path)) {
            findings.push({
              path: rel,
              key: null,
              text: `${rel}: ${field} ${name} points outside the repository (${range})`,
            });
          }
          continue;
        }
        // `workspace:^1.0.0` names the dependency itself; `workspace:other@^1` an alias.
        const alias = /^(@?[^@]+)@/.exec(target)?.[1];
        const wanted = alias ?? name;
        if (!repoPackages.has(wanted)) {
          findings.push({
            path: rel,
            key: null,
            text: `${rel}: ${field} ${name} is ${range}, but no package in the repository is named ${wanted}`,
          });
        }
      }
    }
  }

  const scopeCache = new Map();
  /**
   * The package.json files from the one nearest `dir` (a root-relative directory) up to the root,
   * nearest first, and every dependency name they declare.
   */
  const scope = (dir) => {
    if (scopeCache.has(dir)) return scopeCache.get(dir);
    const above = dir === '.' ? { chain: [], declared: new Set() } : scope(posix.dirname(dir));
    const candidate = dir === '.' ? 'package.json' : `${dir}/package.json`;
    let found = above;
    if (manifests.has(candidate)) {
      found = {
        chain: [candidate, ...above.chain],
        declared: new Set([
          ...declaredIn(manifests.get(candidate), DEPENDENCY_FIELDS),
          ...above.declared,
        ]),
      };
    }
    scopeCache.set(dir, found);
    return found;
  };

  const packers = new Map();
  /** How the publishable package at `manifestPath` decides whether a source file ships. */
  const packerOf = (manifestPath) => {
    if (!packers.has(manifestPath)) {
      packers.set(manifestPath, makePacker(manifestPath, manifests.get(manifestPath), files, read));
    }
    return packers.get(manifestPath);
  };

  for (const rel of files.filter((path) => CODE.test(path))) {
    const text = read(rel);
    const { chain, declared: inScope } = scope(posix.dirname(rel));
    const nearest = chain.length > 0 ? chain[0] : null;
    const pkg = nearest ? manifests.get(nearest) : {};
    // The publishable package whose tarball holds this file, if any.
    const owner = chain.find((path) => isPublishable(manifests.get(path)));
    const ships = owner !== undefined && !TEST_FILE.test(rel) && packerOf(owner)(rel);
    let declared;
    let where;
    if (ships && owner === nearest) {
      // Shipped code: a consumer installs the package's runtime dependencies and nothing else.
      declared = new Set([...declaredIn(pkg, RUNTIME_FIELDS), pkg.name]);
      where = `${nearest} (shipped file: dependencies, peerDependencies or optionalDependencies)`;
    } else if (ships) {
      // A project the package ships whole (a scaffold template) installs its own manifest.
      declared = declaredIn(pkg, DEPENDENCY_FIELDS);
      where = `${nearest} (shipped project)`;
    } else {
      declared = new Set([...inScope, ...repoPackages]);
      where = chain.length > 0 ? chain.join(', ') : 'no package.json';
    }
    const isDeclared = (name) => declared.has(name) || declared.has(typesOf(name));
    for (const { spec, at: offset } of specifiers(text)) {
      // A template string's `${…}` is no literal specifier.
      if (spec.includes('${')) continue;
      const at = `${rel}:${lineOf(text, offset)}`;
      const report = (message) =>
        findings.push({ path: rel, key: spec, text: `${at}: ${message}` });
      if (spec.startsWith('.')) {
        if (!isInside(root, resolve(root, posix.dirname(rel), spec))) {
          report(`relative import '${spec}' leaves the repository`);
        }
        continue;
      }
      // A URL path a page serves (`/runtime-dist/index.js`), not a file in the repository.
      if (spec.startsWith('/')) continue;
      if (isBuiltin(spec)) continue;
      if (spec.startsWith('#')) {
        if (pkg.imports === undefined) {
          report(`'${spec}' is a subpath import, but ${where} has no \`imports\``);
        }
        continue;
      }
      const scheme = /^([a-z][\w+.-]*):/.exec(spec)?.[1];
      if (scheme) {
        if (!(scheme === 'astro' && isDeclared('astro'))) {
          report(`'${spec}' uses the '${scheme}:' scheme, which nothing here provides`);
        }
        continue;
      }
      const name = packageOf(spec);
      if (!isDeclared(name)) {
        report(`'${spec}' imports ${name}, which ${where} does not declare`);
      }
    }
  }
  return findings;
}

/**
 * Checks `root`. Returns the exit status; findings go to stdout.
 * @param {string[]} argv
 */
export function main(argv) {
  const { values, positionals } = parseCliArgs(
    { files: { type: 'string' }, allow: { type: 'string' }, 'allow-stale': { type: 'boolean' } },
    { argv, allowPositionals: true, maxPositionals: 1, errorClass: UsageError }
  );
  if (positionals.length !== 1) throw new UsageError(USAGE);
  const root = resolve(positionals[0]);
  const allow = readAllowlist(root, values.allow, ALLOW_FILE, 'specifier', /^\S+$/);
  const files = listFiles(root, values.files);
  const code = files.filter((path) => CODE.test(path)).length;
  if (code === 0) throw new UsageError(`no code file to check under ${root}`);
  const findings = checkFiles(root, files, (rel) => readFileSync(join(root, rel), 'utf8'));
  const { reported, stale: unmatched, accepted } = applyAllowlist(allow.rows, findings);
  for (const finding of reported) console.log(finding.text);
  const staleFails = values['allow-stale'] !== true;
  const stale = staleFails ? unmatched : [];
  for (const row of unmatched) {
    const message = `${allow.name}:${row.line}: [stale-allow] ${row.path} imports no '${row.key}' that fails`;
    if (staleFails) console.log(`${message}; delete the row`);
    else console.error(`${message} in this tree (not an error with --allow-stale)`);
  }
  for (const { row, count } of accepted) {
    console.error(`allowed: ${row.path} '${row.key}' ${count} import(s): ${row.reason}`);
  }
  if (reported.length > 0 || stale.length > 0) {
    console.error(
      `check-imports: ${reported.length} finding(s), ${stale.length} stale allowlist row(s) in ${code} code files. ` +
        `Declare the dependency in the nearest package.json, or remove the import; ${ALLOW_FILE} lists the accepted exceptions.`
    );
    return 1;
  }
  console.error(`check-imports: ${code} code files clean`);
  return 0;
}

if (isEntryPoint(import.meta.url)) {
  await runGuard('check-imports', () => main(process.argv.slice(2)));
}
