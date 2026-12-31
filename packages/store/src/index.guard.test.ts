import { afterAll, describe, expect, it } from 'vitest';
import * as ts from 'typescript/ast';
import { API } from 'typescript/sync';
import * as kernel from './index.js';
// Load the barrel's own source text (Vite `?raw`) so the guard can parse its declared type-only
// exports: those vanish from the module object but still leak into the public `.d.ts`.
import kernelSource from './index.ts?raw';
import * as internalEntry from './internal.js';
import internalSource from './internal.ts?raw';
import * as workerEntry from './worker.js';
import workerSource from './worker.ts?raw';

// Fixtures for the structural-guard tests: a value export leaked through an intermediate re-export
// hop, and a type-only export, neither of which the real `index.ts` imports. See
// src/__fixtures__/kernel-boundary-leak/*.
import * as fixtureBarrel from './__fixtures__/kernel-boundary-leak/fixture-barrel.js';
import fixtureBarrelSource from './__fixtures__/kernel-boundary-leak/fixture-barrel.ts?raw';

// The generic-core boundary guard. `@statebloom/store` is the intentional, documented public
// API surface a consumer builds on. These tests enforce its two contracts:
//   1. the generic kernel primitives are present and consumable;
//   2. no app-specific (Task/Project/Plan/Comment/Risk/…) entity leaks through it.
// A concrete projection or an app mutation adapter belongs in the application, not here.
//
// The checks enumerate the *resolved* export surface rather than scanning `index.ts` text:
// `Object.keys(kernel)` for the runtime dimension (reflecting however many re-export hops a value
// passed through), and an AST parse of the declared `export type` clauses for the type dimension
// (type-only bindings are erased at runtime, so `n in kernel` is always false for them even though
// the name still leaks into the generated public `.d.ts`).

/**
 * Case-insensitively tokenizes a PascalCase/camelCase export name into its constituent words,
 * e.g. "createCanonicalProjections" -> ["create", "Canonical", "Projections"]. Whole-word
 * comparison (rather than substring matching) is what lets this run against every export name
 * without a fixed allow/deny list: "ProjectionRegistry" and "ProjectedEntity" are legitimate
 * generic kernel exports that merely *contain* the letters "Project", but neither tokenizes to
 * the standalone word "Project".
 */
function tokenize(name: string): string[] {
  return name.match(/[A-Z]+(?![a-z])|[A-Z][a-z0-9]*|[a-z0-9]+/g) ?? [name];
}

// Non-exhaustive app-entity vocabulary from the kernel's own boundary contract (see the module
// doc comment on index.ts). Matched as whole tokens, not substrings, against the resolved export
// surface — so a *new*, never-anticipated leak is still caught, unlike the fixed forbidden-name
// list in the runtime check below.
const FORBIDDEN_ENTITY_ROOTS = [
  'task',
  'project',
  'plan',
  'comment',
  'risk',
  'portfolio',
  'crew',
  'member',
  'delegation',
];

// A tiny, explicit exception list for whole export names that are English homographs of a
// forbidden entity root but are, in fact, generic kernel vocabulary — verified by hand against
// the current export surface. Unlike `FORBIDDEN_ENTITY_ROOTS`, this is NOT a permissive allow
// list for arbitrary future exports: only an exact, whole export name lands here, each entry
// must carry a justification, and it does nothing to shield a *compound* name (e.g.
// "projectDashboard" would still be caught).
const KNOWN_GENERIC_HOMOGRAPHS = new Set([
  'project', // intent/machine's `project(...)`: "to project an entity" (verb), not the noun Project
]);

function findForbiddenEntityLeaks(exportNames: readonly string[]): string[] {
  return exportNames.filter((name) => {
    if (KNOWN_GENERIC_HOMOGRAPHS.has(name)) return false;
    return tokenize(name).some((token) => FORBIDDEN_ENTITY_ROOTS.includes(token.toLowerCase()));
  });
}

/**
 * Structurally collects every name a module declares as a *type-only* export — both
 * `export type { X } from '...'` / inline `export { type X } from '...'`, and local
 * `export type X = ...` / `export interface X {}` declarations. This is the dimension
 * `Object.keys`/`in` can never see: type-only bindings do not exist at runtime.
 */
function collectTypeOnlyExportNames(sourceText: string): string[] {
  const sourceFile = parseModule(sourceText);
  const names: string[] = [];
  for (const statement of sourceFile.statements) {
    if (
      ts.isExportDeclaration(statement) &&
      statement.exportClause &&
      ts.isNamedExports(statement.exportClause)
    ) {
      for (const element of statement.exportClause.elements) {
        if (statement.isTypeOnly || element.isTypeOnly) {
          names.push(element.name.text);
        }
      }
    } else if (
      (ts.isTypeAliasDeclaration(statement) || ts.isInterfaceDeclaration(statement)) &&
      (ts.getCombinedModifierFlags(statement) & ts.ModifierFlags.Export) !== 0
    ) {
      names.push(statement.name.text);
    }
  }
  return names;
}

const api = new API();
afterAll(() => api.close());

function parseModule(sourceText: string): ts.SourceFile {
  return api.createSourceFile('kernel-guard-target.ts', sourceText).sourceFile;
}

/**
 * Structurally collects every *wildcard* re-export (`export * from '...'` and
 * `export type * from '...'`) declared in a module, i.e. an `ExportDeclaration` with a
 * `moduleSpecifier` but no `exportClause`. Neither `collectTypeOnlyExportNames` above nor the
 * plain module-path/name text-scans elsewhere in this file can see through one of these: there is
 * no named-exports clause to walk, so a type-only (or value) export arriving via a wildcard
 * re-export is a blind spot for this whole guard suite. Rather than resolving the wildcard's target
 * module recursively, the guard below asserts that there are none, so a wildcard re-export fails
 * the test instead of opening a silent gap.
 */
function collectWildcardReexportSpecifiers(sourceText: string): string[] {
  const sourceFile = parseModule(sourceText);
  const specifiers: string[] = [];
  for (const statement of sourceFile.statements) {
    if (ts.isExportDeclaration(statement) && statement.moduleSpecifier && !statement.exportClause) {
      const specifier = statement.moduleSpecifier;
      specifiers.push(
        ts.isStringLiteral(specifier) ? specifier.text : specifier.getText(sourceFile)
      );
    }
  }
  return specifiers;
}

describe('@statebloom/store — generic core surface', () => {
  it('exports the generic kernel primitives a consumer needs', () => {
    // projection registry + source factories
    expect(typeof kernel.createProjectionRegistry).toBe('function');
    expect(typeof kernel.createEngineSource).toBe('function');
    // optimism-as-join seam
    expect(typeof kernel.optimisticEntity).toBe('function');
    expect(kernel.OVERLAY_STATUSES).toEqual(['queued', 'pending', 'confirmed']);
    // intent machine + coordinator
    expect(typeof kernel.createLog).toBe('function');
    expect(typeof kernel.submit).toBe('function');
    expect(typeof kernel.createWritePathCoordinator).toBe('function');
    expect(typeof kernel.bootCoordinator).toBe('function');
    // kernel-lite in-memory intent-log store
    expect(typeof kernel.createLocalStore).toBe('function');
    // schema loader + store handle + sync
    expect(typeof kernel.applySchema).toBe('function');
    expect(typeof kernel.createSyncedStore).toBe('function');
  });

  it('does not re-export app-specific entity adapters or task-bound sources', () => {
    const forbiddenNames = [
      'taskMutationAdapter',
      'commentMutationAdapter',
      'createPGliteSource',
      'TaskSource',
      'createCanonicalProjections',
    ];
    const present = forbiddenNames.filter((n) => n in kernel);
    expect(present).toEqual([]);
  });

  it('has a worker entry with what a store worker needs and nothing else', () => {
    expect(Object.keys(workerEntry).sort()).toEqual([
      'createQueryBuilder',
      'createStoreCore',
      'runStoreCore',
    ]);
    expect(collectTypeOnlyExportNames(workerSource).sort()).toEqual([
      'PgliteEngine',
      'ProjectRule',
      'StoreAuth',
      'StoreCore',
      'StoreCoreOptions',
      'StoreEvent',
      'StoreRequest',
      'StoreSession',
      'StoreTable',
      'StoreTables',
    ]);
  });

  it('has every name on one entry', () => {
    const names = [
      ...Object.keys(kernel),
      ...Object.keys(workerEntry),
      ...Object.keys(internalEntry),
      ...[kernelSource, workerSource, internalSource].flatMap(collectTypeOnlyExportNames),
    ];
    expect(names.filter((name, index) => names.indexOf(name) !== index)).toEqual([]);
    expect([workerSource, internalSource].flatMap(collectWildcardReexportSpecifiers)).toEqual([]);
  });

  // ── Structural export-surface guard ─────────────────────────────────────────────────────
  // Complements the named check above with an assertion over the *resolved* export surface, so
  // a leak does not need to be named (or anticipated) in a hardcoded list to be caught.

  it('does not expose any runtime export whose name matches a forbidden app-entity token (resolved surface, not a fixed list)', () => {
    const leaked = findForbiddenEntityLeaks(Object.keys(kernel));
    expect(leaked).toEqual([]);
  });

  it('does not declare any type-only export whose name matches a forbidden app-entity token (survives erasure at runtime)', () => {
    const leaked = findForbiddenEntityLeaks(collectTypeOnlyExportNames(kernelSource));
    expect(leaked).toEqual([]);
  });

  it('contains zero wildcard re-exports, so the named-export scan above is known-complete', () => {
    // `collectTypeOnlyExportNames` can only see a type-only or app-entity leak that arrives through
    // a *named* export clause. A bare `export * from './some-module'` has no exportClause at all,
    // so it is invisible to every check in this suite: a type-only leak riding in on a wildcard
    // would silently defeat the guard. The barrel having no wildcard re-exports is what makes the
    // named-export scan complete. If this assertion fails, index.ts has gained an
    // `export * from '...'` (or `export type * from '...'`): the guard cannot verify a type-only
    // surface behind a wildcard, so make the re-export explicit (named) instead, or extend this
    // guard to resolve that module's exports directly.
    const wildcards = collectWildcardReexportSpecifiers(kernelSource);
    expect(wildcards).toEqual([]);
  });

  it('[structural-guard proof] catches a value leak arriving through an intermediate re-export module, which a plain index.ts text-scan misses', () => {
    // Sanity: the fixture barrel's own source text never mentions the true origin module —
    // only the innocuous "./intermediate" hop — so a module-path text-scan of this barrel would
    // find nothing to flag.
    expect(fixtureBarrelSource.includes('leaked-app-module')).toBe(false);
    expect(typeof fixtureBarrel.crewAssignmentAdapter).toBe('function');

    // Yet the resolved runtime surface — what a consumer actually gets from the barrel — still
    // contains the leaked binding, because ES module re-exports are transparent at the import
    // site regardless of how many hops they passed through.
    const leaked = findForbiddenEntityLeaks(Object.keys(fixtureBarrel));
    expect(leaked).toEqual(['crewAssignmentAdapter']);
  });

  it('[structural-guard proof] catches a type-only leak invisible to `Object.keys`/`in` at runtime', () => {
    // Sanity: type-only exports are erased by the compiler; neither `Object.keys` nor `in` can
    // ever see them, no matter how many hops they were re-exported through.
    expect(Object.keys(fixtureBarrel)).not.toContain('DelegationRecord');
    expect('DelegationRecord' in fixtureBarrel).toBe(false);

    // The structural type-surface scan (AST-based, over the barrel's own declared type exports)
    // still finds it.
    const leaked = findForbiddenEntityLeaks(collectTypeOnlyExportNames(fixtureBarrelSource));
    expect(leaked).toEqual(['DelegationRecord']);
  });
});
