// The publish workflow's invariants (.github/workflows/publish.yml): it runs only when dispatched
// by hand, a dispatch is a dry run unless someone unticks `dry-run`, the OIDC permission sits on
// the publish job and nowhere above it, the publish job alone runs in the `npm-publish`
// environment (so a dry run never waits for an approval), a real publish runs only from `main`
// (the pack job fails first on any other ref, the publish job's condition names `main`), the
// publish job installs and builds nothing (the pack job does, without the OIDC permission), every
// action is pinned to a commit, the disclosure scans gate the dry-run and pack jobs, the one secret
// (FORBIDDEN_PATTERNS) reaches the disclosure job's scan alone, and an input reaches a shell only
// through `env:`. Each rule must report a planted violation and pass without it; the last case
// holds the committed workflow to every rule.
//
// No YAML parser is a dependency of the workspace root (js-yaml belongs to site/, which installs
// separately), so the rules read the text with anchored, indentation-aware patterns. The workflow
// keeps the block style they read: two-space indentation, one key per line.

import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { body, entries, indentOf, lineAt } from './workflow-text.ts';

const REPO_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '../..');

/** A pinned action: `owner/repo[/path]@<40-hex commit> # v<version>`. */
const PINNED_ACTION = /^[\w.-]+\/[\w.-]+(?:\/[\w./-]+)?@[0-9a-f]{40} # v\d/;

/** The one action that is no pin: it comes from the checked-out commit and pins its own (setup-action.test.ts). */
const SETUP = './.github/actions/setup';

/** An input reaching a step through its `env:` block: `NAME: ${{ inputs.<name> }}`. */
const INPUT_IN_ENV = /^[A-Z][A-Z0-9_]*: \$\{\{ inputs\.[\w-]+ \}\}$/;

/** The publish job's condition: a real publish, from `main` only. */
const PUBLISH_IF = `if: "!inputs.dry-run && github.ref == 'refs/heads/main'"`;

/** The pack job's first step condition: the run is on any ref but `main`. */
const NOT_MAIN_IF = "if: github.ref != 'refs/heads/main'";

/** The one secret the workflow reads, as the `env:` entry of the disclosure job's scan step. */
const FORBIDDEN_PATTERNS_ENV = 'FORBIDDEN_PATTERNS: ${{ secrets.FORBIDDEN_PATTERNS }}';

/** The disclosure job's two checks: the scan with the private patterns, then the import check. */
const SCAN_RUN = 'run: node scripts/disclosure/scan-forbidden.mjs .';
const IMPORTS_RUN = /^(?:- )?run: node scripts\/disclosure\/check-imports\.mjs \.$/;

/** A step that installs, builds or runs workspace scripts. */
const INSTALL_OR_BUILD = /\bpnpm\b|\bnpx\b|\bnpm (?:install|i|ci|run|exec|rebuild|pack)\b/;

/**
 * Every rule `text` (a publish workflow) breaks, each a sentence naming the rule.
 *
 * @param text The workflow's YAML text.
 */
function publishWorkflowFindings(text: string): string[] {
  const lines = text.split('\n');
  const findings: string[] = [];

  const triggers = lines.filter((line) => /^["']?(?:on|true)["']?\s*:/.test(line));
  const on = lineAt(lines, /^on:$/, 0);
  const triggerNames = on === -1 ? [] : entries(lines, on);
  if (triggers.length !== 1 || on === -1 || triggerNames.join() !== 'workflow_dispatch:') {
    findings.push(
      'The workflow must trigger on `workflow_dispatch` alone, as an `on:` block; found ' +
        `${JSON.stringify([...triggers, ...triggerNames])}.`
    );
  }

  const dispatch = on === -1 ? -1 : lineAt(lines, /^workflow_dispatch:$/, 2, on);
  const inputs = dispatch === -1 ? -1 : lineAt(lines, /^inputs:$/, 4, dispatch);
  const dryRun = inputs === -1 ? -1 : lineAt(lines, /^dry-run:$/, 6, inputs);
  const dryRunEntries = dryRun === -1 ? [] : entries(lines, dryRun);
  if (!dryRunEntries.includes('type: boolean') || !dryRunEntries.includes('default: true')) {
    findings.push(
      'The `dry-run` input must be `type: boolean` with `default: true`, so a dispatch publishes ' +
        `nothing unless someone unticks it; found ${JSON.stringify(dryRunEntries)}.`
    );
  }

  const topPermissions = lines.filter((line) => /^permissions\s*:/.test(line));
  const top = lineAt(lines, /^permissions:$/, 0);
  const topEntries = top === -1 ? [] : entries(lines, top);
  if (topPermissions.length !== 1 || topEntries.join() !== 'contents: read') {
    findings.push(
      'The top-level `permissions` must be `contents: read` alone; `id-token: write` belongs on ' +
        `the publish job. Found ${JSON.stringify([...topPermissions, ...topEntries])}.`
    );
  }

  const jobPermissions = lines.flatMap((line, index) =>
    indentOf(line) === 4 && line.trim() === 'permissions:' ? [index] : []
  );
  const jobEntries = jobPermissions.map((index) => entries(lines, index).sort().join(', '));
  if (jobEntries.join(' | ') !== 'contents: read, id-token: write') {
    findings.push(
      'One job, the publish job, sets `permissions`, to `contents: read` and `id-token: write`; ' +
        `found ${JSON.stringify(jobEntries)}.`
    );
  }

  const jobs = lineAt(lines, /^jobs:$/, 0);
  const disclosureJob = jobs === -1 ? -1 : lineAt(lines, /^disclosure:$/, 2, jobs);
  const publishJob = jobs === -1 ? -1 : lineAt(lines, /^publish:$/, 2, jobs);
  const packJob = jobs === -1 ? -1 : lineAt(lines, /^pack:$/, 2, jobs);
  const dryRunJob = jobs === -1 ? -1 : lineAt(lines, /^dry-run:$/, 2, jobs);
  const publishEntries = publishJob === -1 ? [] : entries(lines, publishJob);
  const packEntries = packJob === -1 ? [] : entries(lines, packJob);
  const dryRunJobEntries = dryRunJob === -1 ? [] : entries(lines, dryRunJob);
  if (
    !publishEntries.includes('environment: npm-publish') ||
    !publishEntries.includes(PUBLISH_IF) ||
    !publishEntries.includes('needs: pack')
  ) {
    findings.push(
      `The \`publish\` job must run only on a real publish from main (\`${PUBLISH_IF}\`), after ` +
        '`pack` (`needs: pack`), and in `environment: npm-publish`, whose required reviewer ' +
        `approves it; found ${JSON.stringify(publishEntries.filter((entry) => /^(?:if|environment|needs):/.test(entry)))}.`
    );
  }

  const publishSteps = publishJob === -1 ? [] : body(lines, publishJob).map((line) => line.trim());
  const installs = publishSteps.filter(
    (line) => INSTALL_OR_BUILD.test(line) || line.endsWith(SETUP)
  );
  if (installs.length > 0) {
    findings.push(
      'The `publish` job holds `id-token: write`, so it installs and builds nothing; the `pack` ' +
        `job does that. Found ${JSON.stringify(installs)}.`
    );
  }

  const packSteps = packJob === -1 ? [] : body(lines, packJob).map((line) => line.trim());
  const refusal = packSteps.findIndex((line) => line.replace(/^- /, '') === NOT_MAIN_IF);
  const firstAction = packSteps.findIndex((line) => /^(?:- )?uses:/.test(line));
  if (
    !packEntries.includes("if: '!inputs.dry-run'") ||
    packEntries.some((entry) => /^environment:/.test(entry)) ||
    refusal === -1 ||
    (firstAction !== -1 && firstAction < refusal) ||
    !packSteps.slice(refusal).includes('exit 1')
  ) {
    findings.push(
      "The `pack` job must run only on a real publish (`if: '!inputs.dry-run'`), outside any " +
        '`environment`, and fail at its first step on a ref other than main ' +
        `(\`${NOT_MAIN_IF}\`, then \`exit 1\`); found ${JSON.stringify(packEntries.filter((entry) => /^(?:if|environment):/.test(entry)))}.`
    );
  }
  if (
    !dryRunJobEntries.includes('if: inputs.dry-run') ||
    dryRunJobEntries.some((entry) => /^(?:environment|permissions):/.test(entry))
  ) {
    findings.push(
      'The `dry-run` job must run only on a dry run (`if: inputs.dry-run`) and set no ' +
        '`environment` or `permissions`, so it waits for no approval and cannot exchange an OIDC ' +
        `token; found ${JSON.stringify(dryRunJobEntries.filter((entry) => /^(?:if|environment|permissions):/.test(entry)))}.`
    );
  }

  const dryRunSteps = dryRunJob === -1 ? [] : body(lines, dryRunJob).map((line) => line.trim());
  const disclosureSteps =
    disclosureJob === -1 ? [] : body(lines, disclosureJob).map((line) => line.trim());
  if (
    !disclosureSteps.includes(SCAN_RUN) ||
    !disclosureSteps.some((line) => IMPORTS_RUN.test(line)) ||
    disclosureSteps.some((line) => line.includes('--public-only')) ||
    !packEntries.includes('needs: disclosure') ||
    !dryRunJobEntries.includes('needs: disclosure')
  ) {
    findings.push(
      'A `disclosure` job must run `node scripts/disclosure/scan-forbidden.mjs .` with the private ' +
        'patterns (no `--public-only`) and `node scripts/disclosure/check-imports.mjs .`, and the ' +
        '`dry-run` and `pack` jobs must wait for it (`needs: disclosure`).'
    );
  }

  const uses = lines.flatMap((line) => /^\s*(?:- )?uses:\s*(.*)$/.exec(line)?.[1] ?? []);
  if (uses.length === 0) findings.push('The workflow uses no action; expected the setup steps.');
  for (const action of uses) {
    if (PINNED_ACTION.test(action) || action === SETUP) continue;
    findings.push(
      `\`uses: ${action}\` is not pinned to a 40-hex commit SHA with a \`# v<version>\` comment.`
    );
  }

  const cached = [...packSteps, ...dryRunSteps].filter(
    (line) => line === `- uses: ${SETUP}`
  ).length;
  if ([...packSteps, ...dryRunSteps].filter((line) => line === 'cache: false').length !== cached) {
    findings.push(
      'The `pack` and `dry-run` jobs must restore no cache (`cache: false` on the setup action).'
    );
  }

  // The disclosure job's lines: up to the next content line at the job's indentation or less.
  const nextJob =
    disclosureJob === -1
      ? -1
      : lines.findIndex(
          (line, index) =>
            index > disclosureJob &&
            line.trim() !== '' &&
            !line.trim().startsWith('#') &&
            indentOf(line) <= 2
        );
  const straySecrets = lines.filter(
    (line, index) =>
      /\$\{\{\s*secrets\./.test(line) &&
      !(
        line.trim() === FORBIDDEN_PATTERNS_ENV &&
        disclosureJob !== -1 &&
        index > disclosureJob &&
        (nextJob === -1 || index < nextJob)
      )
  );
  if (straySecrets.length > 0) {
    findings.push(
      'The workflow reads a secret other than FORBIDDEN_PATTERNS in the disclosure job; trusted ' +
        `publishing needs no registry token, so none may reach the publish job. Found ${JSON.stringify(straySecrets.map((line) => line.trim()))}.`
    );
  }

  for (const line of lines) {
    if (!/\binputs\./.test(line) || !line.includes('${{')) continue;
    if (INPUT_IN_ENV.test(line.trim())) continue;
    findings.push(
      `\`${line.trim()}\` expands an input outside an \`env:\` entry; pass inputs to a shell ` +
        'through `env:` only.'
    );
  }
  return findings;
}

const SHA = 'a'.repeat(40);

const VALID = `# Header.
name: Publish

on:
  workflow_dispatch:
    inputs:
      dry-run:
        description: 'Dry run'
        type: boolean
        default: true

permissions:
  contents: read

concurrency:
  group: publish
  cancel-in-progress: false

jobs:
  disclosure:
    runs-on: ubuntu-latest
    timeout-minutes: 10
    steps:
      - uses: actions/checkout@${SHA} # v7.0.1
        with:
          persist-credentials: false
      - name: Scan for forbidden text
        env:
          ${FORBIDDEN_PATTERNS_ENV}
        ${SCAN_RUN}
      - run: node scripts/disclosure/check-imports.mjs .
  dry-run:
    needs: disclosure
    if: inputs.dry-run
    runs-on: ubuntu-latest
    timeout-minutes: 45
    steps:
      - uses: actions/checkout@${SHA} # v7.0.1
        with:
          persist-credentials: false
      - run: pnpm release --dry-run
  pack:
    needs: disclosure
    if: '!inputs.dry-run'
    runs-on: ubuntu-latest
    timeout-minutes: 45
    steps:
      - name: Refuse a ref other than main
        ${NOT_MAIN_IF}
        run: |
          echo "::error::Not main."
          exit 1
      - uses: actions/checkout@${SHA} # v7.0.1
        with:
          persist-credentials: false
      - uses: pnpm/action-setup@${SHA} # v6.1.0
      - uses: ${SETUP}
        with:
          cache: false
      - run: pnpm install --frozen-lockfile
      - run: pnpm release --pack-only release-pack
      - uses: actions/upload-artifact@${SHA} # v7.0.2
        with:
          name: release-pack
          path: release-pack/
  publish:
    needs: pack
    ${PUBLISH_IF}
    environment: npm-publish
    runs-on: ubuntu-latest
    timeout-minutes: 45
    permissions:
      contents: read
      id-token: write
    steps:
      - uses: actions/checkout@${SHA} # v7.0.1
        with:
          persist-credentials: false
      - uses: actions/download-artifact@${SHA} # v8.0.2
        with:
          name: release-pack
          path: release-pack
      - run: node scripts/statebloom-release.mjs --publish-packed release-pack
`;

describe('publish workflow', () => {
  it('passes a workflow that keeps every rule', () => {
    expect(publishWorkflowFindings(VALID)).toEqual([]);
  });

  it.each([
    {
      name: 'a push trigger',
      from: '  workflow_dispatch:\n',
      to: '  push:\n  workflow_dispatch:\n',
      expected: '`on:` block',
    },
    {
      name: 'a second, inline trigger key',
      from: 'on:\n',
      to: '"on": [push]\non:\n',
      expected: '`on:` block',
    },
    {
      name: 'a top-level id-token',
      from: '  contents: read\n\n',
      to: '  contents: read\n  id-token: write\n\n',
      expected: 'top-level',
    },
    {
      name: 'top-level write-all',
      from: 'permissions:\n  contents: read\n',
      to: 'permissions: write-all\n',
      expected: 'top-level',
    },
    {
      name: 'a job without id-token',
      from: '      id-token: write\n',
      to: '',
      expected: 'One job, the publish job',
    },
    {
      name: 'a job with another write permission',
      from: '      id-token: write\n',
      to: '      id-token: write\n      packages: write\n',
      expected: 'One job, the publish job',
    },
    {
      name: 'a publish job without its environment',
      from: '    environment: npm-publish\n',
      to: '',
      expected: '`publish` job must run only on a real publish',
    },
    {
      name: 'a publish job in another environment',
      from: 'environment: npm-publish',
      to: 'environment: production',
      expected: '`publish` job must run only on a real publish',
    },
    {
      name: 'a publish job that also runs on a dry run',
      from: `    ${PUBLISH_IF}\n`,
      to: "    if: github.ref == 'refs/heads/main'\n",
      expected: '`publish` job must run only on a real publish',
    },
    {
      name: 'a publish job that runs from any ref',
      from: PUBLISH_IF,
      to: "if: '!inputs.dry-run'",
      expected: '`publish` job must run only on a real publish from main',
    },
    {
      name: 'a publish job that does not wait for the pack job',
      from: '    needs: pack\n',
      to: '',
      expected: '`publish` job must run only on a real publish',
    },
    {
      name: 'an install in the publish job',
      from: '      - run: node scripts/statebloom-release',
      to: '      - run: pnpm install --frozen-lockfile\n      - run: node scripts/statebloom-release',
      expected: 'installs and builds nothing',
    },
    {
      name: 'a build in the publish job',
      from: '      - run: node scripts/statebloom-release',
      to: '      - run: npm ci && npm run build\n      - run: node scripts/statebloom-release',
      expected: 'installs and builds nothing',
    },
    {
      name: 'the setup action, which installs, in the publish job',
      from: '      - run: node scripts/statebloom-release',
      to: `      - uses: ${SETUP}\n      - run: node scripts/statebloom-release`,
      expected: 'installs and builds nothing',
    },
    {
      name: 'a pack job that restores a cache',
      from: '        with:\n          cache: false\n',
      to: '',
      expected: 'must restore no cache',
    },
    {
      name: 'a local action other than the setup',
      from: `uses: ${SETUP}\n        with:\n          cache: false\n`,
      to: 'uses: ./.github/actions/other\n',
      expected: '`uses: ./.github/actions/other` is not pinned',
    },
    {
      name: 'a pack job in the environment',
      from: "    if: '!inputs.dry-run'\n",
      to: "    if: '!inputs.dry-run'\n    environment: npm-publish\n",
      expected: '`pack` job must run only on a real publish',
    },
    {
      name: 'a pack job with the OIDC permission',
      from: "    if: '!inputs.dry-run'\n",
      to: "    if: '!inputs.dry-run'\n    permissions:\n      id-token: write\n",
      expected: 'One job, the publish job',
    },
    {
      name: 'a pack job that does not refuse another ref',
      from: `        ${NOT_MAIN_IF}\n`,
      to: '',
      expected: '`pack` job must run only on a real publish',
    },
    {
      name: 'a pack job that refuses another ref after checking out',
      from: '      - name: Refuse a ref other than main\n',
      to: `      - uses: actions/checkout@${SHA} # v7.0.1\n      - name: Refuse a ref other than main\n`,
      expected: '`pack` job must run only on a real publish',
    },
    {
      name: 'a pack job that only warns on another ref',
      from: '          exit 1\n',
      to: '',
      expected: '`pack` job must run only on a real publish',
    },
    {
      name: 'a dry-run job in the environment',
      from: '    if: inputs.dry-run\n',
      to: '    if: inputs.dry-run\n    environment: npm-publish\n',
      expected: '`dry-run` job must run only on a dry run',
    },
    {
      name: 'a dry-run job that is not selected by the input',
      from: '    if: inputs.dry-run\n',
      to: '',
      expected: '`dry-run` job must run only on a dry run',
    },
    {
      name: 'a tag pin',
      from: `pnpm/action-setup@${SHA} # v6.1.0`,
      to: 'pnpm/action-setup@v6',
      expected: '`uses: pnpm/action-setup@v6` is not pinned',
    },
    {
      name: 'a short SHA',
      from: `actions/checkout@${SHA}`,
      to: `actions/checkout@${SHA.slice(0, 12)}`,
      expected: 'is not pinned',
    },
    {
      name: 'a pin without its version comment',
      from: `@${SHA} # v6.1.0`,
      to: `@${SHA}`,
      expected: 'is not pinned',
    },
    {
      name: 'a dry-run default of false',
      from: 'default: true',
      to: 'default: false',
      expected: '`dry-run` input',
    },
    {
      name: 'a dry-run without a default',
      from: '        default: true\n',
      to: '',
      expected: '`dry-run` input',
    },
    {
      name: 'a string dry-run',
      from: 'type: boolean',
      to: 'type: string',
      expected: '`dry-run` input',
    },
    {
      name: 'a registry token',
      from: '      - run: pnpm install',
      to: '      - env:\n          NODE_AUTH_TOKEN: ${{ secrets.NPM_TOKEN }}\n        run: pnpm install',
      expected: 'reads a secret',
    },
    {
      name: 'the patterns secret outside the disclosure job',
      from: '      - run: pnpm release --dry-run',
      to: `      - env:\n          ${FORBIDDEN_PATTERNS_ENV}\n        run: pnpm release --dry-run`,
      expected: 'reads a secret',
    },
    {
      name: 'another secret in the disclosure job',
      from: `          ${FORBIDDEN_PATTERNS_ENV}\n`,
      to: `          ${FORBIDDEN_PATTERNS_ENV}\n          TOKEN: \${{ secrets.NPM_TOKEN }}\n`,
      expected: 'reads a secret',
    },
    {
      name: 'a scan with the built-in rules alone',
      from: SCAN_RUN,
      to: `${SCAN_RUN.slice(0, -2)} --public-only .`,
      expected: 'A `disclosure` job must run',
    },
    {
      name: 'a disclosure job without the import check',
      from: '      - run: node scripts/disclosure/check-imports.mjs .\n',
      to: '',
      expected: 'A `disclosure` job must run',
    },
    {
      name: 'a pack job that does not wait for the scans',
      from: "    needs: disclosure\n    if: '!inputs.dry-run'\n",
      to: "    if: '!inputs.dry-run'\n",
      expected: 'A `disclosure` job must run',
    },
    {
      name: 'a dry-run job that does not wait for the scans',
      from: '    needs: disclosure\n    if: inputs.dry-run\n',
      to: '    if: inputs.dry-run\n',
      expected: 'A `disclosure` job must run',
    },
    {
      name: 'an input expanded in a script',
      from: 'run: pnpm release --dry-run',
      to: 'run: echo ${{ inputs.dry-run }}; pnpm release --dry-run',
      expected: 'outside an `env:` entry',
    },
  ])('reports $name', ({ from, to, expected }) => {
    const planted = VALID.replace(from, to);
    expect(planted).not.toBe(VALID);
    expect(publishWorkflowFindings(planted)).toEqual([expect.stringContaining(expected)]);
  });

  it('holds for .github/workflows/publish.yml', () => {
    const text = readFileSync(resolve(REPO_ROOT, '.github/workflows/publish.yml'), 'utf8');
    expect(publishWorkflowFindings(text)).toEqual([]);
  });
});
