#!/usr/bin/env node
// Prints which jobs the files changed between two commits can affect, as `gallery=`, `webkit=`,
// `webkit_gallery=`, `store_tests=` and `component_tests=` lines in the form $GITHUB_OUTPUT takes. CI's
// `changes` job runs it for a pull request. When it cannot tell what changed, every line says `true`.
//
// Usage: node scripts/ci-scope.mjs <base> <head>
import { execFileSync } from 'node:child_process';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  componentTestsAffected,
  galleryAffected,
  storeAffected,
  macosAffected,
  workspaceClosure,
} from './lib/change-scope.mjs';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');

function changedFiles(base, head) {
  // An empty one would make git compare HEAD with itself and find no change.
  if (base === '' || head === '') throw new Error('a commit to compare is not known');
  // `--no-renames`: a file moved out of a package into site/ must still count as a package change.
  return execFileSync('git', ['diff', '--name-only', '--no-renames', `${base}...${head}`], {
    encoding: 'utf8',
  })
    .split('\n')
    .filter(Boolean);
}

function scopeOf(base, head) {
  const files = changedFiles(base, head);
  const { webkit, webkitGallery } = macosAffected(files);
  return {
    gallery: galleryAffected(files),
    webkit,
    webkit_gallery: webkitGallery,
    store_tests: storeAffected(files, workspaceClosure(ROOT, ['@statebloom/store'])),
    component_tests: componentTestsAffected(files),
  };
}

const [base, head] = process.argv.slice(2);
if (base === undefined || head === undefined) {
  console.error('Usage: node scripts/ci-scope.mjs <base> <head>');
  process.exit(2);
}
let scope;
try {
  scope = scopeOf(base, head);
} catch (error) {
  const [reason] = String(error.message).split('\n');
  console.error(
    `::warning::ci-scope: running everything, since what changed is unknown: ${reason}`
  );
  scope = {
    gallery: true,
    webkit: true,
    webkit_gallery: true,
    store_tests: true,
    component_tests: true,
  };
}
for (const [name, affected] of Object.entries(scope)) console.log(`${name}=${affected}`);
