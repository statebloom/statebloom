// Pure logic for the create-statebloom CLI (bin/create-statebloom.mjs, compiled from
// src/create-statebloom.mts). Kept free of readline/process/argv concerns so it can be
// unit-tested in isolation from CLI I/O.

import { existsSync, readdirSync, statSync } from 'node:fs';

/** Fallback project name used when a user-supplied name sanitizes down to nothing. */
export const DEFAULT_PROJECT_NAME = 'sb-app';

// Characters allowed in the body of a sanitized name, mirroring npm package-name rules
// (lowercase letters, digits, '.', '_', '-'). Everything else becomes a hyphen.
const INVALID_NAME_CHARS = /[^a-z0-9._-]+/g;
const LEADING_DOT_UNDERSCORE_OR_HYPHEN = /^[._-]+/;
const TRAILING_HYPHENS = /-+$/;
const REPEATED_HYPHENS = /-+/g;
// npm's max package-name length.
const MAX_NAME_LENGTH = 214;

/**
 * Turns arbitrary user input (a positional CLI arg, a prompt answer, or a target
 * directory's basename) into a name that is safe to use both as a directory name and as
 * a `package.json` `name` field. Falls back to `DEFAULT_PROJECT_NAME` when the input
 * sanitizes down to an empty string.
 */
export function sanitizeProjectName(rawName: string): string {
  const lowered = rawName.trim().toLowerCase();
  const withHyphenatedWhitespace = lowered.replaceAll(/\s+/g, '-');
  const withValidChars = withHyphenatedWhitespace.replaceAll(INVALID_NAME_CHARS, '-');
  const withoutLeadingJunk = withValidChars.replace(LEADING_DOT_UNDERSCORE_OR_HYPHEN, '');
  const withCollapsedHyphens = withoutLeadingJunk.replaceAll(REPEATED_HYPHENS, '-');
  const withoutTrailingHyphens = withCollapsedHyphens.replace(TRAILING_HYPHENS, '');
  const truncated = withoutTrailingHyphens.slice(0, MAX_NAME_LENGTH);

  return truncated.length > 0 ? truncated : DEFAULT_PROJECT_NAME;
}

/**
 * Refusal check: true when `targetPath` already exists and is either a
 * non-empty directory or a non-directory (a file/symlink sitting where a directory is
 * expected) — both cases the CLI must refuse to scaffold into without overwriting.
 * False when the path is absent, or is an existing empty directory.
 */
export function isNonEmptyDirectory(targetPath: string): boolean {
  if (!existsSync(targetPath)) {
    return false;
  }

  const stats = statSync(targetPath);
  if (!stats.isDirectory()) {
    return true;
  }

  return readdirSync(targetPath).length > 0;
}

/**
 * Rewrites a `package.json` file's `name` field to `newName` and removes its `description`,
 * preserving every other field and its original key order (single JSON.parse/JSON.stringify round trip;
 * no templating engine, no new dependency).
 */
export function rewritePackageJsonName(packageJsonContents: string, newName: string): string {
  const parsed: unknown = JSON.parse(packageJsonContents);

  if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) {
    throw new Error('Expected template package.json to contain a JSON object at its top level.');
  }

  // Validated immediately above (object, non-null, non-array) — the JSON.parse boundary
  // this cast sits at.
  const updated: Record<string, unknown> = {
    ...(parsed as Record<string, unknown>),
    name: newName,
  };
  // The template's description describes the scaffold, never the app made from it.
  delete updated.description;

  return `${JSON.stringify(updated, null, 2)}\n`;
}
