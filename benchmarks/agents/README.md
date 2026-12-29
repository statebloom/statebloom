# Agent eval

This eval gives coding agents the same small applications to write in StateBloom, React, Lit and Solid, and scores what
they hand in with a test they never see. It answers whether an agent builds a correct and accessible application with
StateBloom as reliably as with the others, and which mistakes StateBloom could detect and does not. No measured run has
been made yet, so there are no results here.

## What is compared

| Arm               | Starts from                                     | For the agent                                     |
| ----------------- | ----------------------------------------------- | ------------------------------------------------- |
| `statebloom`      | the `--minimal` scaffold with the router and ui | `AGENTS.md`, the skill, the MCP server, `verify`  |
| `statebloom-bare` | the same                                        | `verify` only, to show what the guidance is worth |
| `react`           | Vite, shadcn/ui, TanStack Router and Query      | shadcn's MCP server                               |
| `lit`             | Vite, Web Awesome                               | the skill in the Web Awesome package              |
| `solid`           | Vite, Solid 2, its router                       | the skills in the `solid-js` package              |

In React, Lit and Solid, `npm run verify` is the type check and the production build. The versions are pinned in
`arms/*/starter/package.json`; the CLI of shadcn/ui, which is pinned too, fetches its components when a starter is
prepared.

Each arm gets four tasks, in `tasks/`: a form with errors from the server (`form`), a list to reorder (`list`), pages
with addresses (`route`) and a write that another user's write conflicts with (`conflict`). A fifth, `react-field`, puts
an `sb-input` in an existing React application. It runs in the StateBloom arms and is outside the verdict.

A task has one prompt for all stacks and one hidden test. The test finds everything by role and accessible name, presses
real keys in Chromium, and scans with axe.

## The verdict

A measured eval is five runs of each task, arm and model family (Claude, GPT and Gemini, one mid-tier model of each).
`AGENT_RULE` in `config.mjs` was fixed before any run. StateBloom passes when it is at or better than the median of React,
Lit and Solid on all three measures, and on no task passes less often than the weakest of them:

- **Passed:** the share of runs whose hand-in passes every functional check of the hidden test.
- **Effort:** the median turns and tokens until `npm run verify` first passes. Both have to hold. A run in which it never
  passes counts as endless. Tokens are the output and the input that was not in the provider's cache.
- **Accessibility:** the defects left at hand-in, per run. A failed accessibility check is one, and so is each axe rule.

A run ends when the agent says it is done, or fails at 80 turns or 45 minutes.

## Run it

Build the workspace first (`pnpm -r run build`) and install Chromium (`pnpm exec playwright install chromium`).

```
pnpm eval:agents --check                              # is the hidden test right? No model, no cost
pnpm eval:agents --smoke --task form --arm statebloom  # does the harness work? No model, no cost
```

`--check` runs each hidden test on a reference solution in every stack, which has to pass, and on that solution with
planted defects, each of which has to fail the check it names. `--smoke` hands in the reference solution in place of a
model. Its result goes to `.work/`, and the summary refuses it.

A measured run costs money. It needs [omp](https://omp.sh), one program for all models, with a profile of its own, so
that no setting, skill or memory of yours reaches the agent. Log in to the three providers once:

```
omp --profile statebloom-eval
```

Then, from a clean commit, for each task, arm, family and repeat:

```
pnpm eval:agents --task form --arm statebloom --model claude:anthropic/<exact model> --repeat 1
pnpm eval:agents:summary
```

The agent works in a copy of the starter in the temporary directory, with approval for every command, so use a machine
or an account where that is acceptable. Each run writes one file to `results/`, with the commit, the exact versions, each
check and each step of the score. Commit it, whatever it says. The transcript stays in `benchmarks/.work/`, because it may
have private text. A run whose agent read this repository is marked, and gives no verdict.

The summary prints the scores and the verdict, and lists the failures in the StateBloom arms that no `SBnnn` code
reported. Each of those is a candidate for a diagnostic.

## What this does not measure

- How the page looks, or how well the code reads.
- Larger applications, or changes to existing code, beyond `react-field`.
- What an agent does with a person who answers its questions.
- What a model learned of a stack before the run. React has far more public code than StateBloom, and the scores include
  that, because it is what an agent brings to a project.
