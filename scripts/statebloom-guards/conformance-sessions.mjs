#!/usr/bin/env node
// Every file in packages/ui/conformance/sessions/ is a session with a person, in the format of
// scripts/conformance/sessions.mjs: no other field, and each finding with its issue or the reason why
// it has none. No session is required, and none holds a release back.
//
// Usage: node scripts/statebloom-guards/conformance-sessions.mjs [--root <dir>]
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { sessionProblems, SESSIONS_DIR } from '../conformance/sessions.mjs';
import { parseOptions, rootFrom, runGuard } from './lib.mjs';

await runGuard('conformance-sessions', () => {
  const root = rootFrom(parseOptions(process.argv.slice(2), ['root']));
  const dir = join(root, SESSIONS_DIR);
  const names = existsSync(dir) ? readdirSync(dir).filter((name) => name !== 'README.md') : [];
  const problems = names.toSorted().flatMap((name) => {
    const file = `${SESSIONS_DIR}/${name}`;
    if (!name.endsWith('.json')) return [`${file} is not a session file (.json)`];
    let session;
    try {
      session = JSON.parse(readFileSync(join(dir, name), 'utf8'));
    } catch (error) {
      return [`${file} is not JSON: ${error.message}`];
    }
    return sessionProblems(session).map((problem) => `${file} ${problem}`);
  });
  for (const problem of problems) console.error(problem);
  if (problems.length > 0) {
    console.error(`FAIL conformance-sessions: ${problems.length} problem(s).`);
    return 1;
  }
  console.log(`OK conformance-sessions: ${names.length} session(s).`);
  return 0;
});
