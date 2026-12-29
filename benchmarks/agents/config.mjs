// benchmarks/agents/config.mjs — what an agent eval is pinned to, and the rule that turns its results into a
// verdict. The owner decided the rule, the stacks, the models, the repeats and the tasks on 2026-12-27, before any
// run. Change them only in a change that says why, never beside a new results file.

import { homedir } from 'node:os';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

export const AGENTS_DIR = dirname(fileURLToPath(import.meta.url));
export const REPO_ROOT = resolve(AGENTS_DIR, '../..');
/** Transcripts and smoke results. Ignored by git. */
export const WORK_DIR = resolve(AGENTS_DIR, '../.work/agents');
/**
 * The starters and the packed packages. Outside the repository, because a project names the path of its packages, and
 * an agent that follows it must not come to the hidden tests.
 */
export const STARTERS_DIR = resolve(
  process.env.XDG_CACHE_HOME ?? resolve(homedir(), '.cache'),
  'statebloom-agent-eval'
);
/** One file for each measured run. It has scores and no transcript. Committed. */
export const RESULTS_DIR = resolve(AGENTS_DIR, 'results');

/**
 * The arms. `stack` names the directory under arms/ with its starter and reference solutions. Each starts from an
 * empty page with its component library installed, and from what the stack ships for a coding agent:
 *   - statebloom: the `--minimal` scaffold, with AGENTS.md, the skill and the MCP server;
 *   - statebloom-bare: the same without any of these, so that the difference is what the guidance is worth;
 *   - react: shadcn/ui, with its MCP server;
 *   - lit: Web Awesome, with the skill in its package;
 *   - solid: with the skills in the `solid-js` package. It has no component library.
 */
export const ARMS = {
  statebloom: { guided: true, stack: 'statebloom' },
  'statebloom-bare': { guided: false, stack: 'statebloom' },
  react: { guided: true, stack: 'react' },
  lit: { guided: true, stack: 'lit' },
  solid: { guided: true, stack: 'solid' },
};
export const SUBJECT = 'statebloom';
export const COMPARISON = ['react', 'lit', 'solid'];

/** The tasks of the pass rule. */
export const TASKS = ['form', 'list', 'route', 'conflict'];
/** Adds an `sb-*` field to a React application: the StateBloom arms only, and outside the pass rule. */
export const ADOPTION_TASK = 'react-field';

/** One mid-tier model of each. A run names the exact version, and its result records it. */
export const MODELS = ['claude', 'gpt', 'gemini'];

/** The size of a measured eval. */
export const REPEATS = 5;

/** A hand-in counts when the agent ends its work by itself within these. */
export const LIMITS = { minutes: 45, turns: 80 };

/**
 * The verdict, in the shape of FAST_RULE. StateBloom passes when it is at or better than the median of the
 * comparison stacks on each measure, and on no task passes less often than the weakest of them.
 *   - passed: the share of runs whose first hand-in passes every functional check of the hidden test.
 *   - effort: turns, and tokens, until `npm run verify` first passes. Both have to hold. A run in which it never
 *     passes counts as endless.
 *   - accessibility: the defects that the hidden test finds after the agent calls the work done, per run.
 */
export const AGENT_RULE = {
  measures: ['passed', 'effort', 'accessibility'],
  noTaskBelowWeakest: true,
};
