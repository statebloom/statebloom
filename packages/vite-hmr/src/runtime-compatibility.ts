// Protocol compatibility between this plugin's injected code and the consumer's
// installed `@statebloom/view`.
//
// `injectDefineViewHmr` (see `vite-statebloom-hmr.ts`) emits string literals referencing two named
// `@statebloom/view/dev` exports (`installDefineViewHotReload`, `acceptDefineViewHotReload`) into the
// consumer's own module source — this package never imports `@statebloom/view` itself (see the
// package README's "Why no `@statebloom/view` dependency" section), so a mismatched or missing
// install cannot be caught by TypeScript at this package's own build time. Without an active check,
// the failure mode is a `ReferenceError`/`undefined is not a function` thrown from inside the
// consumer's own component module at the moment of the first hot edit — a confusing place to debug
// a dependency-version problem.
//
// Two things carry the compatibility signal, and both read the same single source of truth,
// `package.json`'s `peerDependencies["@statebloom/view"]`:
// 1. The manifest itself — the passive, versioned signal: npm/pnpm warn (but do not block) on an
//    unsatisfied peer range at install time.
// 2. `assertRuntimeCompatibility` below — the active signal: `statebloomDefineViewHmr()`'s
//    `configResolved` hook resolves the consumer's actually-installed `@statebloom/view` and checks
//    its version against the range this module reads from its own manifest at run time, throwing a
//    named, actionable diagnostic into Vite's own error surface (dev-server startup failure, not a
//    silent pass-through) when it doesn't match.
//
// No second copy of the range exists in the source, so a `@statebloom/view` version bump that moves
// the manifest's range moves the check with it. In the workspace the specifier is `workspace:^0.1.0`;
// pnpm rewrites that to `^0.1.0` when it packs, and this module strips the `workspace:` prefix so the
// same code reads both forms. `package.json` is always part of the published tarball and sits one
// directory above both `src/` and `dist/`, so the same relative path works from source and from the
// built package.
//
// This is a narrow version-range check, not a general plugin/runtime negotiation protocol — it only
// ever needs to answer "is the installed @statebloom/view compatible with the HMR protocol this
// plugin's injected code assumes". The manifest range is therefore limited to the three forms a
// pinned StateBloom peer uses (`^x.y.z`, `~x.y.z`, `x.y.z`), evaluated with semver's own caret,
// tilde and prerelease rules. Anything else is a bug in this package's manifest and throws.
import { existsSync, readFileSync, realpathSync } from 'node:fs';
import { dirname, join, sep } from 'node:path';
import { fileURLToPath } from 'node:url';

const OWN_MANIFEST_PATH = fileURLToPath(new URL('../package.json', import.meta.url));
const WORKSPACE_PREFIX = 'workspace:';

interface SemVer {
  readonly major: number;
  readonly minor: number;
  readonly patch: number;
  readonly prerelease: readonly string[];
}

interface ParsedRange {
  readonly base: SemVer;
  readonly operator: '^' | '~' | '=';
}

const SEMVER =
  /^(\d+)\.(\d+)\.(\d+)(?:-([0-9A-Za-z-]+(?:\.[0-9A-Za-z-]+)*))?(?:\+[0-9A-Za-z-]+(?:\.[0-9A-Za-z-]+)*)?$/;
const RANGE = /^([\^~]?)(\S+)$/;
const NUMERIC_IDENTIFIER = /^\d+$/;

/** Parse a full semver string (`major.minor.patch`, optional prerelease, optional build metadata,
 * which is ignored). Returns `null` for anything else. */
function parseSemVer(text: string): SemVer | null {
  const match = SEMVER.exec(text);
  if (match === null) return null;
  const [, major, minor, patch, prerelease] = match;
  if (major === undefined || minor === undefined || patch === undefined) return null;
  return {
    major: Number(major),
    minor: Number(minor),
    patch: Number(patch),
    prerelease: prerelease === undefined ? [] : prerelease.split('.'),
  };
}

/** Parse the plain range forms this module evaluates: `^x.y.z`, `~x.y.z` or `x.y.z`. */
function parseRange(text: string): ParsedRange | null {
  const match = RANGE.exec(text);
  if (match === null) return null;
  const [, operator, version] = match;
  if (version === undefined) return null;
  const base = parseSemVer(version);
  if (base === null) return null;
  return { operator: operator === '^' || operator === '~' ? operator : '=', base };
}

function unsupportedRange(range: string, where: string): Error {
  return new Error(
    `@statebloom/vite-hmr: unsupported @statebloom/view range "${range}" in ${where}. Expected ` +
      `"^x.y.z", "~x.y.z" or "x.y.z" (optionally behind "${WORKSPACE_PREFIX}").`
  );
}

function compareIdentifiers(a: string, b: string): number {
  const aNumeric = NUMERIC_IDENTIFIER.test(a);
  const bNumeric = NUMERIC_IDENTIFIER.test(b);
  if (aNumeric && bNumeric) return Math.sign(Number(a) - Number(b));
  if (aNumeric) return -1;
  if (bNumeric) return 1;
  return a < b ? -1 : a > b ? 1 : 0;
}

/** A release outranks any prerelease of the same `major.minor.patch`; prerelease identifiers compare
 * left to right, and the longer list wins when one is a prefix of the other. */
function comparePrerelease(a: readonly string[], b: readonly string[]): number {
  if (a.length === 0 || b.length === 0) return Math.sign(b.length - a.length);
  for (const [index, identifier] of a.entries()) {
    const other = b[index];
    if (other === undefined) return 1;
    const order = compareIdentifiers(identifier, other);
    if (order !== 0) return order;
  }
  return a.length < b.length ? -1 : 0;
}

function compareSemVer(a: SemVer, b: SemVer): number {
  return (
    Math.sign(a.major - b.major) ||
    Math.sign(a.minor - b.minor) ||
    Math.sign(a.patch - b.patch) ||
    comparePrerelease(a.prerelease, b.prerelease)
  );
}

/** The exclusive upper bound of a caret or tilde range: caret keeps the leftmost non-zero part of
 * `major.minor.patch` fixed, tilde keeps `major.minor`. */
function exclusiveUpperBound({ operator, base }: ParsedRange): SemVer {
  const release = (major: number, minor: number, patch: number): SemVer => ({
    major,
    minor,
    patch,
    prerelease: [],
  });
  if (operator === '~') return release(base.major, base.minor + 1, 0);
  if (base.major > 0) return release(base.major + 1, 0, 0);
  if (base.minor > 0) return release(0, base.minor + 1, 0);
  return release(0, 0, base.patch + 1);
}

/** Semver's `satisfies`, including its prerelease rule: a prerelease version satisfies a range only
 * when the range's own lower bound is a prerelease of the same `major.minor.patch`. */
function satisfies(version: SemVer, range: ParsedRange): boolean {
  if (range.operator === '=') return compareSemVer(version, range.base) === 0;
  if (version.prerelease.length > 0) {
    const { base } = range;
    const sameRelease =
      version.major === base.major && version.minor === base.minor && version.patch === base.patch;
    if (base.prerelease.length === 0 || !sameRelease) return false;
  }
  return (
    compareSemVer(version, range.base) >= 0 &&
    compareSemVer(version, exclusiveUpperBound(range)) < 0
  );
}

/**
 * Read the `@statebloom/view` range this plugin's injected code was built against from a
 * `package.json`'s `peerDependencies["@statebloom/view"]` (this package's own manifest by default),
 * with any `workspace:` prefix removed. The version-less workspace forms (`workspace:^`,
 * `workspace:~`, `workspace:*`) are refused: pnpm fills them in from the sibling package's version
 * only at pack time, so the manifest alone does not name a range.
 */
export function readCompatibleRuntimeRange(manifestPath: string = OWN_MANIFEST_PATH): string {
  // Fail-loud parse-once boundary, matching this repo's own JSON-parsing convention.
  const manifest: unknown = JSON.parse(readFileSync(manifestPath, 'utf8'));
  const peers =
    typeof manifest === 'object' && manifest !== null && 'peerDependencies' in manifest
      ? manifest.peerDependencies
      : undefined;
  const specifier =
    typeof peers === 'object' && peers !== null && '@statebloom/view' in peers
      ? peers['@statebloom/view']
      : undefined;
  if (typeof specifier !== 'string') {
    throw new Error(
      `@statebloom/vite-hmr: ${manifestPath} declares no peerDependencies["@statebloom/view"] ` +
        `range — cannot check @statebloom/view compatibility.`
    );
  }
  const range = specifier.startsWith(WORKSPACE_PREFIX)
    ? specifier.slice(WORKSPACE_PREFIX.length)
    : specifier;
  if (parseRange(range) === null) throw unsupportedRange(specifier, manifestPath);
  return range;
}

/** The `@statebloom/view` version range this plugin's injected code was built against: this
 * package's own `peerDependencies["@statebloom/view"]`, read from its `package.json`. */
export const COMPATIBLE_RUNTIME_RANGE: string = readCompatibleRuntimeRange();

/**
 * The result of {@link checkRuntimeCompatibility}: whether the installed version satisfies the
 * range, and a message when it does not.
 */
export interface RuntimeCompatibilityResult {
  readonly compatible: boolean;
  /** Present (and actionable) only when `compatible` is `false`. */
  readonly message?: string;
}

/**
 * Check an installed `@statebloom/view` version string against `range` (by default
 * {@link COMPATIBLE_RUNTIME_RANGE}) using semver's caret, tilde and prerelease rules. A prerelease
 * runtime version is compatible only when `range` itself names a prerelease of the same release, as
 * with npm's own peer check; otherwise it sorts below the release the range starts at, or outside it.
 * Pure and filesystem-free, so it is unit-testable directly — `assertRuntimeCompatibility`
 * below is the only caller that needs real module resolution, and delegates the actual compatibility
 * decision here.
 */
export function checkRuntimeCompatibility(
  installedVersion: string,
  range: string = COMPATIBLE_RUNTIME_RANGE
): RuntimeCompatibilityResult {
  const parsedRange = parseRange(range);
  if (parsedRange === null) {
    // Only reachable if the manifest range itself is malformed — a bug in this package, not a
    // consumer misconfiguration, so it throws rather than returning a "your fault" diagnostic.
    throw unsupportedRange(range, 'the range passed to checkRuntimeCompatibility');
  }
  const installed = parseSemVer(installedVersion);
  if (installed === null) {
    return {
      compatible: false,
      message:
        `@statebloom/vite-hmr: could not parse the installed @statebloom/view version ` +
        `("${installedVersion}") as semver. The defineView HMR protocol this plugin injects assumes ` +
        `a @statebloom/view release matching ${range} — reinstall a supported version.`,
    };
  }
  if (satisfies(installed, parsedRange)) return { compatible: true };
  const prereleaseNote =
    installed.prerelease.length > 0
      ? `A prerelease satisfies a range only when the range itself names a prerelease of the same ` +
        `release. `
      : '';
  return {
    compatible: false,
    message:
      `@statebloom/vite-hmr: installed @statebloom/view@${installedVersion} does not satisfy the ` +
      `defineView HMR protocol range ${range} this plugin was built against. ${prereleaseNote}` +
      `The wiring this plugin injects (installDefineViewHotReload/acceptDefineViewHotReload) ` +
      `assumes that protocol; a mismatched runtime can throw at the first edit instead of hot-` +
      `swapping. Install a compatible @statebloom/view (${range}), or a ` +
      `matching @statebloom/vite-hmr release.`,
  };
}

/**
 * Locate the installed `@statebloom/view`'s `package.json` by walking up from `consumerRoot` (a Vite
 * project root) the same way Node's own CommonJS/ESM resolution walks `node_modules` directories —
 * checking `<dir>/node_modules/@statebloom/view/package.json` at `consumerRoot` and every ancestor,
 * stopping at the filesystem root.
 *
 * Deliberately a hand-rolled walk rather than `require.resolve(...)`/`require.resolve.paths(...)`,
 * for two independent reasons: (1) `@statebloom/view`'s `exports` map does not expose a
 * `./package.json` subpath (matching every other StateBloom package's `exports` shape), so
 * `require.resolve('@statebloom/view/package.json')` would throw `ERR_PACKAGE_PATH_NOT_EXPORTED`
 * for a real install; and (2) `require.resolve.paths` returns unrelated global search paths (this
 * package's own vitest/pnpm-store internals) when called from code under Vitest's module-execution
 * model, so under test it would resolve this package's own package.json instead. Reading
 * `node_modules` off disk directly avoids depending on `require`'s runtime-specific path-search
 * behavior entirely.
 */
function findRuntimePackageJsonPath(consumerRoot: string): string | null {
  let dir = consumerRoot;
  for (;;) {
    const candidate = join(dir, 'node_modules', '@statebloom', 'view', 'package.json');
    if (existsSync(candidate)) return candidate;
    const parent = dirname(dir);
    if (parent === dir) return null; // reached the filesystem root — nothing found
    dir = parent;
  }
}

/** Whether the consumer's `@statebloom/view` is a link to a directory outside `node_modules`, as in a
 * workspace. Vite serves such a package from its files and never bundles it unless told to. */
export function isRuntimeLinked(consumerRoot: string): boolean {
  const packageJsonPath = findRuntimePackageJsonPath(consumerRoot);
  return (
    packageJsonPath !== null && !realpathSync(packageJsonPath).split(sep).includes('node_modules')
  );
}

/** Read and validate the `version` field out of a `package.json` file, without trusting its shape
 * (fail-loud parse-once boundary, matching this repo's own JSON-parsing convention). */
function readPackageVersion(packageJsonPath: string): string {
  const raw = readFileSync(packageJsonPath, 'utf8');
  const parsed: unknown = JSON.parse(raw);
  const version =
    typeof parsed === 'object' && parsed !== null && 'version' in parsed
      ? parsed.version
      : undefined;
  if (typeof version !== 'string') {
    throw new Error(
      `@statebloom/vite-hmr: ${packageJsonPath} has no string "version" field — cannot check @statebloom/` +
        `view compatibility.`
    );
  }
  return version;
}

/**
 * Resolve the consumer's actually-installed `@statebloom/view` and throw a named, actionable
 * diagnostic if it is missing or version-incompatible with `range` (by default
 * {@link COMPATIBLE_RUNTIME_RANGE}). Called from `statebloomDefineViewHmr()`'s `configResolved`
 * hook — real filesystem resolution, so it fails at dev-server startup (Vite's own error surface)
 * rather than inside the consumer's component module at the first hot edit.
 */
export function assertRuntimeCompatibility(
  consumerRoot: string,
  range: string = COMPATIBLE_RUNTIME_RANGE
): void {
  const packageJsonPath = findRuntimePackageJsonPath(consumerRoot);
  if (packageJsonPath === null) {
    throw new Error(
      `@statebloom/vite-hmr: could not resolve "@statebloom/view" from ${consumerRoot}. This plugin's ` +
        `injected HMR wiring calls installDefineViewHotReload/acceptDefineViewHotReload from ` +
        `@statebloom/view — install a compatible version (${range}) before using ` +
        `@statebloom/vite-hmr, e.g. \`npm install @statebloom/view\`.`
    );
  }
  const installedVersion = readPackageVersion(packageJsonPath);
  const result = checkRuntimeCompatibility(installedVersion, range);
  if (!result.compatible) {
    // `checkRuntimeCompatibility` only omits `message` when `compatible` is `true`, so this branch
    // always has one — the `??` guards against that invariant being loosened.
    throw new Error(
      result.message ?? `@statebloom/vite-hmr: incompatible @statebloom/view@${installedVersion}.`
    );
  }
}
