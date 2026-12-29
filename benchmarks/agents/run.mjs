#!/usr/bin/env node
// benchmarks/agents/run.mjs — gives one task to one arm and writes a result file. Method, setup and commands:
// benchmarks/agents/README.md.
//
// Usage: node benchmarks/agents/run.mjs --task <id> --arm <id> (--model <family>:<provider/model> [--repeat <n>] | --smoke)
//        node benchmarks/agents/run.mjs --check [--task <id>] [--arm <stack>]
//   (pnpm eval:agents)
//   --model    the measured run, which costs money. The family is claude, gpt or gemini; the rest is the exact
//              model, as `omp --model` takes it. Writes benchmarks/agents/results/<time>-<task>-<arm>-<family>-<n>.json.
//   --repeat   which of the repeats this is, from 1 (default 1)
//   --smoke    the same steps with the reference solution in place of a model, to prove the harness. Costs nothing.
//              Its result goes to .work/ and summary.mjs refuses it.
//   --check    for each task and stack: the hidden test passes on the reference solution and fails on each planted
//              defect, in the check the defect names.
//   --fresh    prepare the starters again
// Exit: 0 done, whatever the score; 1 --check found a solution or a defect that scores wrong; 2 bad usage or a failure.

import {
  chmodSync,
  copyFileSync,
  existsSync,
  mkdirSync,
  readFileSync,
  writeFileSync,
} from 'node:fs';
import { cp, mkdtemp, rm } from 'node:fs/promises';
import { spawnSync } from 'node:child_process';
import { tmpdir } from 'node:os';
import { join, relative } from 'node:path';
import { parseArgs } from 'node:util';
import { isEntryPoint } from '../../scripts/lib/entry-point.mjs';
import { runGuard, UsageError } from '../../scripts/statebloom-guards/lib.mjs';
import { gitSha } from '../harness/preflight.mjs';
import {
  ADOPTION_TASK,
  AGENTS_DIR,
  ARMS,
  LIMITS,
  MODELS,
  REPEATS,
  REPO_ROOT,
  RESULTS_DIR,
  TASKS,
  WORK_DIR,
} from './config.mjs';
import { describeAgent, runAgent } from './harness/agent.mjs';
import { runHiddenTest, scoreOf } from './harness/hidden-test.mjs';
import {
  createProject,
  describeProject,
  prepareStarter,
  referenceDir,
  stackOf,
} from './harness/project.mjs';
import {
  effortUntilVerified,
  readVerify,
  wasNearRepository,
  withoutRepository,
} from './harness/score.mjs';
import { COMMON_PROMPT, TASKS_BY_ID } from './tasks/index.mjs';

const say = (message) => console.log(`eval: ${message}`);

function parseCommand(argv) {
  let values;
  try {
    ({ values } = parseArgs({
      args: argv,
      options: {
        arm: { type: 'string' },
        check: { default: false, type: 'boolean' },
        fresh: { default: false, type: 'boolean' },
        model: { type: 'string' },
        repeat: { default: '1', type: 'string' },
        smoke: { default: false, type: 'boolean' },
        task: { type: 'string' },
      },
    }));
  } catch (error) {
    throw new UsageError(error.message);
  }
  const { arm, check, fresh, model, smoke, task } = values;
  if (task !== undefined && !(task in TASKS_BY_ID)) {
    throw new UsageError(`--task is one of ${Object.keys(TASKS_BY_ID).join(', ')}`);
  }
  if (check) return { arm, check, fresh, task };
  if (task === undefined || arm === undefined || !(arm in ARMS)) {
    throw new UsageError(`needs --task and --arm, one of ${Object.keys(ARMS).join(', ')}`);
  }
  if (task === ADOPTION_TASK && ARMS[arm].stack !== 'statebloom') {
    throw new UsageError(`${ADOPTION_TASK} is for the StateBloom arms only`);
  }
  if (smoke === (model !== undefined)) throw new UsageError('needs either --model or --smoke');
  const repeat = Number(values.repeat);
  if (!Number.isInteger(repeat) || repeat < 1 || repeat > REPEATS) {
    throw new UsageError(`--repeat is 1 to ${REPEATS}`);
  }
  if (smoke) return { arm, fresh, repeat, smoke, task };
  const [family, exact] = [model.slice(0, model.indexOf(':')), model.slice(model.indexOf(':') + 1)];
  if (!MODELS.includes(family) || !exact.includes('/')) {
    throw new UsageError(
      `--model is ${MODELS.join(', ')} with an exact model, as claude:anthropic/<model>`
    );
  }
  return { arm, family, fresh, model: exact, repeat, task };
}

/** Runs a command in the project, and returns what it printed with its status. */
function runIn(dir, command, args) {
  const { error, status, stderr, stdout } = spawnSync(command, args, {
    cwd: dir,
    encoding: 'utf8',
    maxBuffer: 64 * 1024 * 1024,
  });
  if (error) throw error;
  return { output: `${stdout}${stderr}`, status: status ?? 1, stdout };
}

/** Builds the project and runs the hidden test. A project that does not build fails every check. */
async function testProject(dir, task) {
  await rm(join(dir, 'dist'), { force: true, recursive: true });
  const build = runIn(dir, 'npm', ['run', 'build']);
  if (build.status !== 0 || !existsSync(join(dir, 'dist/index.html'))) {
    const problem = `npm run build failed: ${build.output.trim().split('\n').slice(-6).join(' ')}`;
    return {
      builds: false,
      checks: task.checks.map(({ id, kind }) => ({ id, kind, problems: [problem.slice(0, 600)] })),
    };
  }
  return { builds: true, checks: await runHiddenTest(task, join(dir, 'dist')) };
}

/** The agent of a smoke run: it puts the reference solution in the project and verifies it. */
function runReference({ dir, env, stack, task }) {
  const verify = () => spawnSync('npm', ['run', 'verify'], { cwd: dir, env, stdio: 'inherit' });
  return (async () => {
    await cp(referenceDir(stack, task), dir, { recursive: true });
    const turns = [{ at: Date.now(), tokens: 1 }];
    verify();
    turns.push({ at: Date.now(), tokens: 1 });
    return { endedBy: /** @type {const} */ ('agent'), models: ['reference solution'], turns };
  })();
}

async function runOne(command) {
  const { arm, family = 'smoke', model, repeat, smoke = false, task: id } = command;
  const task = TASKS_BY_ID[id];
  const stack = stackOf(arm, id);
  if (!smoke) {
    const dirty = runIn(REPO_ROOT, 'git', ['status', '--porcelain']).stdout.trim();
    if (dirty !== '')
      throw new UsageError(
        'the working tree has uncommitted changes, so no commit describes the run'
      );
  }
  say(`preparing ${arm} for ${id}`);
  await prepareStarter(stack, { fresh: command.fresh });
  const home = await mkdtemp(join(tmpdir(), 'agent-eval-'));
  const dir = join(home, 'app');
  await createProject(dir, { arm, task: id });
  const environment = {
    ...describeProject(dir),
    agent: smoke ? 'none' : describeAgent(),
    node: process.version,
  };

  const bin = join(home, 'bin');
  mkdirSync(bin);
  for (const name of ['npm', 'npx', 'pnpm']) {
    copyFileSync(join(AGENTS_DIR, 'harness/command-log.mjs'), join(bin, name));
    chmodSync(join(bin, name), 0o755);
  }
  // A file without an extension is a module only by this.
  writeFileSync(join(bin, 'package.json'), '{"type":"module"}');
  const commandLog = join(home, 'commands.jsonl');
  writeFileSync(commandLog, '');
  const outside = withoutRepository(process.env, REPO_ROOT);
  const env = {
    ...outside,
    AGENT_EVAL_LOG: commandLog,
    AGENT_EVAL_PATH: outside.PATH,
    PATH: `${bin}:${outside.PATH}`,
  };

  const startedAt = new Date();
  const name = `${startedAt.toISOString().replaceAll(/[:.]/g, '-')}-${id}-${arm}-${family}-${repeat}`;
  const transcript = join(WORK_DIR, 'transcripts', `${name}.jsonl`);
  mkdirSync(join(WORK_DIR, 'transcripts'), { recursive: true });
  say(smoke ? 'handing in the reference solution' : `giving the task to ${model}`);
  const agent = smoke
    ? await runReference({ dir, env, stack, task: id })
    : await runAgent({ dir, env, model, prompt: `${task.prompt}${COMMON_PROMPT}`, transcript });
  const finishedAt = new Date();

  say('running the hidden test');
  const commands = readFileSync(commandLog, 'utf8')
    .split('\n')
    .filter(Boolean)
    .map((line) => JSON.parse(line));
  // Before the build, which writes to the project.
  const verify =
    ARMS[arm].stack === 'statebloom' && stack === 'statebloom' ? readVerify(dir) : null;
  const { builds, checks } = await testProject(dir, task);
  const handedIn = agent.endedBy === 'agent';
  const score = scoreOf(checks);
  const result = {
    schema: 1,
    suite: 'agents',
    kind: smoke ? 'smoke' : 'measured',
    commit: gitSha(),
    task: id,
    arm,
    model: { family, versions: agent.models },
    repeat,
    startedAt: startedAt.toISOString(),
    finishedAt: finishedAt.toISOString(),
    limits: LIMITS,
    environment,
    // The agent read the repository, where the hidden test and the solutions are.
    contaminated: !smoke && wasNearRepository(readFileSync(transcript, 'utf8'), REPO_ROOT),
    endedBy: agent.endedBy,
    builds,
    passed: handedIn && score.passed,
    accessibilityDefects: score.accessibilityDefects,
    turns: agent.turns.length,
    tokens: agent.turns.reduce((sum, turn) => sum + turn.tokens, 0),
    untilVerified: effortUntilVerified(agent.turns, commands),
    codes: [...new Set(commands.flatMap(({ codes }) => codes))].toSorted(),
    verify,
    checks,
  };
  const target = join(smoke ? join(WORK_DIR, 'smoke') : RESULTS_DIR, `${name}.json`);
  mkdirSync(join(target, '..'), { recursive: true });
  writeFileSync(target, `${JSON.stringify(result, null, 2)}\n`);
  if (!smoke) say(`the transcript is ${relative(REPO_ROOT, transcript)}, which git ignores`);
  await rm(home, { force: true, recursive: true });
  if (smoke) {
    // No score: it would be the reference solution's.
    say(`the harness works from start to end; ${relative(REPO_ROOT, target)} cannot be published`);
    return score.passed && score.accessibilityDefects === 0 && result.untilVerified !== null
      ? 0
      : 1;
  }
  say(
    `${result.passed ? 'passed' : 'failed'}, ${result.accessibilityDefects} accessibility defects, ${result.turns} turns: ${relative(REPO_ROOT, target)}`
  );
  return 0;
}

/** What is wrong with the reference solution and the planted defects of one task in one stack. */
async function checkReference(stack, task) {
  const reference = referenceDir(stack, task.id);
  const arm = stack === 'react-app' ? 'statebloom' : stack;
  const home = await mkdtemp(join(tmpdir(), 'agent-eval-check-'));
  const dir = join(home, 'app');
  const problems = [];
  try {
    await createProject(dir, { arm, task: task.id });
    await cp(reference, dir, { recursive: true });
    const verify = runIn(dir, 'npm', ['run', 'verify']);
    if (verify.status !== 0) problems.push(`npm run verify fails:\n${verify.output}`);
    const { checks } = await testProject(dir, task);
    for (const { id, problems: found } of checks) {
      if (found.length > 0) problems.push(`the solution fails ${id}: ${found.join('; ')}`);
    }
    const defects = JSON.parse(readFileSync(join(reference, 'defects.json'), 'utf8'));
    for (const { fails, file, find, replace } of defects) {
      const path = join(dir, file);
      const source = readFileSync(path, 'utf8');
      if (source.split(find).length !== 2) {
        problems.push(`${file} does not have ${JSON.stringify(find)} once`);
        continue;
      }
      writeFileSync(
        path,
        source.replace(find, () => replace)
      );
      const { builds, checks: seeded } = await testProject(dir, task);
      writeFileSync(path, source);
      const failed = seeded.filter((check) => check.problems.length > 0).map(({ id }) => id);
      if (!builds)
        problems.push(`the defect for ${fails} does not build: ${seeded[0].problems[0]}`);
      else if (!failed.includes(fails)) {
        problems.push(
          `the defect for ${fails} is not found; failed: ${failed.join(', ') || 'none'}`
        );
      }
    }
  } finally {
    await rm(home, { force: true, recursive: true });
  }
  return problems;
}

async function checkReferences({ arm, fresh, task }) {
  const stacks = [...new Set(Object.values(ARMS).map(({ stack }) => stack))];
  const pairs = [
    ...TASKS.flatMap((id) => stacks.map((stack) => [stack, id])),
    ['react-app', ADOPTION_TASK],
  ].filter(([stack, id]) => (arm ?? stack) === stack && (task ?? id) === id);
  if (pairs.length === 0) throw new UsageError(`there is no ${task ?? ''} for ${arm}`);
  for (const stack of new Set(pairs.map(([each]) => each))) await prepareStarter(stack, { fresh });
  let failed = 0;
  for (const [stack, id] of pairs) {
    const problems = await checkReference(stack, TASKS_BY_ID[id]);
    failed += problems.length;
    console.log(`${problems.length === 0 ? 'OK' : 'FAIL'} ${id} in ${stack}`);
    for (const problem of problems) console.log(`  ${problem}`);
  }
  return failed === 0 ? 0 : 1;
}

async function main(argv) {
  const command = parseCommand(argv);
  return command.check ? checkReferences(command) : runOne(command);
}

if (isEntryPoint(import.meta.url)) await runGuard('eval', () => main(process.argv.slice(2)));
