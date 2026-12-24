#!/usr/bin/env node
// Prints `gallery=true` or `gallery=false` for the files changed between two commits, in the form
// $GITHUB_OUTPUT takes. CI's `changes` job runs it for a pull request.
//
// Usage: node scripts/ci-gallery-scope.mjs <base> <head>
import { execFileSync } from 'node:child_process';
import { galleryAffected } from './lib/change-scope.mjs';

const [base, head] = process.argv.slice(2);
if (base === undefined || head === undefined) {
  console.error('Usage: node scripts/ci-gallery-scope.mjs <base> <head>');
  process.exit(2);
}
// `--no-renames`: a file moved out of a package into site/ must still count as a package change.
const files = execFileSync('git', ['diff', '--name-only', '--no-renames', `${base}...${head}`], {
  encoding: 'utf8',
})
  .split('\n')
  .filter(Boolean);
console.log(`gallery=${galleryAffected(files)}`);
