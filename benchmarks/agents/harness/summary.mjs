// benchmarks/agents/harness/summary.mjs — turns the result files of an eval into its scores and verdict. Pure.

import { AGENT_RULE, ARMS, COMPARISON, MODELS, REPEATS, SUBJECT, TASKS } from '../config.mjs';

const median = (values) => {
  const sorted = values.toSorted((a, b) => a - b);
  const middle = sorted.length >> 1;
  return sorted.length % 2 === 1 ? sorted[middle] : (sorted[middle - 1] + sorted[middle]) / 2;
};
const mean = (values) => values.reduce((sum, value) => sum + value, 0) / values.length;

/** Why a set of results gives no verdict; empty when it does. */
export function refusals(results) {
  const reasons = [];
  for (const { arm, contaminated, kind, repeat, task } of results) {
    if (kind !== 'measured')
      reasons.push(`${task} in ${arm} is a ${kind} result, which proves the harness only`);
    if (contaminated)
      reasons.push(`${task} in ${arm}, repeat ${repeat}: the agent read this repository`);
  }
  const commits = new Set(results.map(({ commit }) => commit));
  if (commits.size > 1) reasons.push(`the results are of ${commits.size} commits`);
  for (const task of TASKS) {
    for (const arm of [SUBJECT, ...COMPARISON]) {
      for (const family of MODELS) {
        const runs = results.filter(
          (each) => each.task === task && each.arm === arm && each.model.family === family
        );
        const repeats = new Set(runs.map(({ repeat }) => repeat));
        if (repeats.size !== REPEATS || runs.length !== REPEATS) {
          reasons.push(`${task} in ${arm} with ${family} has ${runs.length} of ${REPEATS} runs`);
        }
      }
    }
  }
  return reasons;
}

/** The scores of some runs. Effort is a median, since a run in which verify never passed is endless. */
function scoresOf(runs) {
  const effort = (key) => median(runs.map(({ untilVerified }) => untilVerified?.[key] ?? Infinity));
  return {
    accessibility: mean(runs.map(({ accessibilityDefects }) => accessibilityDefects)),
    passed: mean(runs.map(({ passed }) => (passed ? 1 : 0))),
    runs: runs.length,
    tokens: effort('tokens'),
    turns: effort('turns'),
  };
}

/** The scores of each arm, over the tasks of the rule and for each task. */
export function summarize(results) {
  return Object.fromEntries(
    Object.keys(ARMS).flatMap((arm) => {
      const own = results.filter((each) => each.arm === arm);
      if (own.length === 0) return [];
      const inRule = own.filter(({ task }) => TASKS.includes(task));
      const byTask = Object.fromEntries(
        [...new Set(own.map(({ task }) => task))].map((task) => [
          task,
          scoresOf(own.filter((each) => each.task === task)),
        ])
      );
      return [[arm, { byTask, ...(inRule.length > 0 ? { overall: scoresOf(inRule) } : {}) }]];
    })
  );
}

/** Applies AGENT_RULE to the scores of `summarize`. */
export function judge(summary) {
  const subject = summary[SUBJECT];
  const others = COMPARISON.map((arm) => summary[arm]);
  const middle = (key) => median(others.map(({ overall }) => overall[key]));
  const holds = {
    accessibility: subject.overall.accessibility <= middle('accessibility'),
    effort: subject.overall.turns <= middle('turns') && subject.overall.tokens <= middle('tokens'),
    passed: subject.overall.passed >= middle('passed'),
  };
  const measures = Object.fromEntries(
    AGENT_RULE.measures.map((measure) => [measure, holds[measure]])
  );
  const belowWeakest = TASKS.filter(
    (task) =>
      subject.byTask[task].passed < Math.min(...others.map(({ byTask }) => byTask[task].passed))
  );
  return {
    belowWeakest,
    measures,
    passes:
      Object.values(measures).every(Boolean) &&
      !(AGENT_RULE.noTaskBelowWeakest && belowWeakest.length > 0),
  };
}

/**
 * The failed checks of the StateBloom arms that no diagnostic code reported, neither in a command the agent ran nor in
 * the verify of what it handed in: each is a mistake that StateBloom could detect and does not.
 */
export function candidateDiagnostics(results) {
  const found = new Map();
  for (const { arm, checks, codes, model, task, verify } of results) {
    if (ARMS[arm]?.stack !== 'statebloom') continue;
    const reported =
      codes.length > 0 || verify?.findings.some(({ code }) => /^SB\d{3}$/.test(code ?? ''));
    if (reported) continue;
    for (const { id, problems } of checks) {
      if (problems.length === 0) continue;
      const key = `${task} ${id}`;
      const entry = found.get(key) ?? {
        arms: new Set(),
        check: id,
        count: 0,
        models: new Set(),
        problem: problems[0],
        task,
      };
      entry.count += 1;
      entry.arms.add(arm);
      entry.models.add(model.family);
      found.set(key, entry);
    }
  }
  return [...found.values()]
    .map(({ arms, models, ...rest }) => ({ ...rest, arms: [...arms], models: [...models] }))
    .toSorted((a, b) => b.count - a.count);
}
