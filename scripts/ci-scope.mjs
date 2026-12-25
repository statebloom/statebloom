#!/usr/bin/env node
// Prints which jobs the files changed between two commits can affect, as `gallery=`, `webkit=` and
// `webkit_gallery=` lines in the form $GITHUB_OUTPUT takes. CI's `changes` job runs it for a pull
// request.
//
// Usage: node scripts/ci-scope.mjs <base> <head>
import { execFileSync } from 'node:child_process';
import { galleryAffected, macosAffected } from './lib/change-scope.mjs';

const [base, head] = process.argv.slice(2);
if (base === undefined || head === undefined) {
  console.error('Usage: node scripts/ci-scope.mjs <base> <head>');
  process.exit(2);
}
// `--no-renames`: a file moved out of a package into site/ must still count as a package change.
const files = execFileSync('git', ['diff', '--name-only', '--no-renames', `${base}...${head}`], {
  encoding: 'utf8',
})
  .split('\n')
  .filter(Boolean);
const { webkit, webkitGallery } = macosAffected(files);
console.log(`gallery=${galleryAffected(files)}`);
console.log(`webkit=${webkit}`);
console.log(`webkit_gallery=${webkitGallery}`);
