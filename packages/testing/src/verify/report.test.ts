// How statebloom-verify reads each rung's tool. Every fixture is output captured from the real tool
// against a scaffolded app with one planted mistake (the same mistakes create-statebloom-smoke
// plants in its `verify` step); the ast-grep and axe captures keep only the fields the reader uses.
import { describe, expect, it } from 'vitest';
import { parseVerifyArgs } from './cli.js';
import {
  axeFindings,
  bootFindings,
  consoleFindings,
  formatReport,
  handChecksAfter,
  parseAstGrepJson,
  parseOxlintUnix,
  parseTemplateJson,
  parseTscOutput,
  toVerifyDocument,
} from './report.js';
import type { BootReport, HelpLookup, RungResult } from './report.js';

/** `statebloom-help <code>`'s Rewrite line for the codes these fixtures use. */
const REWRITES: Readonly<Record<string, string>> = {
  SB101:
    'Call defineView({ tag, ... }) or defineElement(tag, Class) for the tag, and import the module that does.',
  SB107: 'Fix what template() or state() threw.',
  SB201: 'Write ${count()} instead of ${count}: call the signal to read its value.',
  SB203:
    'Read the signal inside computed(), effect(), template() or a returned closure, or wrap a deliberate snapshot in untrack() or .peek().',
};
const lookup: HelpLookup = (code) => REWRITES[code];

describe('typecheck rung', () => {
  it('names the file, line and the type fix for a tsc error', () => {
    const output =
      "src/verify-seed.ts(1,14): error TS2322: Type 'string' is not assignable to type 'number'.\n";
    expect(parseTscOutput(output)).toEqual([
      {
        code: 'TS2322',
        column: 14,
        file: 'src/verify-seed.ts',
        line: 1,
        location: 'src/verify-seed.ts:1',
        message: "TS2322: Type 'string' is not assignable to type 'number'.",
        fix: 'Make the value and the declared type agree.',
      },
    ]);
  });

  it('reports an unlocated error, such as an unreadable tsconfig', () => {
    const [finding] = parseTscOutput("error TS5083: Cannot read file '/app/tsconfig.json'.\n");
    expect(finding?.location).toBeUndefined();
    expect(finding?.message).toBe("TS5083: Cannot read file '/app/tsconfig.json'.");
  });
});

describe('template rung', () => {
  const finding = {
    code: 'SB201',
    column: 27,
    file: 'src/verify-seed.ts',
    fix: 'Write ${count()} instead of ${count}: call the signal to read its value.',
    line: 2,
    message: '[SB201] Bare signal `count` in a template renders the signal function.',
    rule: 'bare-signal-read',
  };

  it('keeps what the check says, and names the rule and the line for the text report', () => {
    const stdout = JSON.stringify({
      version: 1,
      ok: false,
      files: 1,
      templates: 1,
      findings: [finding],
    });
    expect(parseTemplateJson(stdout)).toEqual([
      {
        ...finding,
        location: 'src/verify-seed.ts:2',
        message: `bare-signal-read: ${finding.message}`,
      },
    ]);
  });

  it('treats other output as a failed check, not as a clean one', () => {
    expect(parseTemplateJson('')).toBeUndefined();
    expect(parseTemplateJson('tsc could not check the project')).toBeUndefined();
  });
});

describe('lint rung', () => {
  it('gives an SB-coded ast-grep error the registered rewrite and the help command', () => {
    const stdout = JSON.stringify([
      {
        file: 'src/verify-seed.ts',
        range: { start: { line: 2, column: 30 } },
        ruleId: 'bare-signal-read',
        severity: 'error',
        note: 'To hand the signal itself to an element, use a property binding (`.prop=${signal}`).',
        message:
          '[SB201] Bare signal `count` in an html`` template renders the signal function, not its value. Call it: `${count()}`. See: https://docs.statebloom.dev/diagnostics/#bare-signal-read',
      },
      {
        file: 'src/clock.ts',
        range: { start: { line: 4 } },
        ruleId: 'signal-polling',
        severity: 'warning',
        message: '[SB204] setInterval polls signal `count`.',
      },
    ]);
    const parsed = parseAstGrepJson(stdout, lookup);
    expect(parsed?.errors).toHaveLength(1);
    const [error] = parsed?.errors ?? [];
    expect(error?.location).toBe('src/verify-seed.ts:3');
    expect(error).toMatchObject({
      code: 'SB201',
      column: 31,
      file: 'src/verify-seed.ts',
      line: 3,
      rule: 'bare-signal-read',
    });
    expect(error?.fix).toContain('Write ${count()} instead of ${count}');
    expect(error?.fix).toContain('`npx --no statebloom-help SB201`');
    expect(error?.fix).toContain('property binding');
    expect(parsed?.warnings).toEqual(['src/clock.ts:5 [SB204] setInterval polls signal `count`.']);
  });

  it('names the rule id on a finding that has no SB code', () => {
    const stdout = JSON.stringify([
      {
        file: 'src/a.ts',
        message: 'Use the registry helper.',
        range: { start: { line: 1 } },
        ruleId: 'no-bare-custom-element-define',
        severity: 'error',
      },
      {
        file: 'src/b.ts',
        message: 'Registers `app-x` as a global custom element.',
        range: { start: { line: 4 } },
        ruleId: 'custom-element-registration',
        severity: 'info',
      },
      {
        file: 'src/c.ts',
        message: '[SB106] Exported mount function.',
        range: { start: { line: 0 } },
        ruleId: 'mount-host-compose',
        severity: 'warning',
      },
    ]);
    const parsed = parseAstGrepJson(stdout, lookup);
    expect(parsed?.errors[0]?.message).toBe(
      '[no-bare-custom-element-define] Use the registry helper.'
    );
    expect(parsed?.warnings).toEqual([
      'src/b.ts:5 [custom-element-registration] Registers `app-x` as a global custom element.',
      'src/c.ts:1 [SB106] Exported mount function.',
    ]);
  });

  it('treats non-JSON output as a failed scan, not as a clean one', () => {
    expect(parseAstGrepJson('Error: Cannot find sgconfig.yml', lookup)).toBeUndefined();
    expect(parseAstGrepJson('', lookup)).toEqual({ errors: [], warnings: [] });
  });

  it('fails on an oxlint error and keeps a warning as a note', () => {
    const output = [
      'src/a.ts:2:3: `debugger` statement is not allowed [Error/eslint(no-debugger)]',
      'src/b.ts:7:1: Unused variable [Warning/eslint(no-unused-vars)]',
      '',
      '2 problems',
    ].join('\n');
    const { errors, warnings } = parseOxlintUnix(output);
    expect(errors).toEqual([
      {
        column: 3,
        file: 'src/a.ts',
        line: 2,
        rule: 'eslint(no-debugger)',
        location: 'src/a.ts:2',
        message: 'eslint(no-debugger): `debugger` statement is not allowed',
        fix: "Change the line so eslint(no-debugger) no longer reports it; `npx --no oxlint .` prints the rule's help.",
      },
    ]);
    expect(warnings).toEqual(['src/b.ts:7 Unused variable (eslint(no-unused-vars))']);
  });
});

const EMPTY_BOOT: BootReport = {
  axe: true,
  console: [],
  contrastUnchecked: false,
  loadErrors: [],
  runtimeErrors: [],
  skippedScripts: [],
  unregistered: [],
  violations: [],
};

describe('boot rung', () => {
  const SB203 =
    '[SB203] <sb-verify-seed>: A signal or prop was read at the top level of state(), which runs once per element. See: https://docs.statebloom.dev/diagnostics/#top-level-signal-read.';

  it('fails on a coded dev diagnostic and names its rewrite, counting repeats once', () => {
    const { findings, notes } = consoleFindings(
      [
        { level: 'warn', text: 'Lit is in dev mode. Not recommended for production!' },
        { level: 'warn', text: SB203 },
        { level: 'warn', text: SB203 },
      ],
      lookup
    );
    expect(notes).toEqual([]);
    expect(findings).toEqual([
      {
        code: 'SB203',
        message: `${SB203} (2 times)`,
        fix: `${REWRITES.SB203} \`npx --no statebloom-help SB203\` prints the details.`,
      },
    ]);
  });

  it('fails on a render error that an element contained, though nothing was thrown', () => {
    const SB107 =
      '[SB107] <task-row>: its render threw, so the element shows nothing: TypeError: x is null See: https://docs.statebloom.dev/diagnostics/#render-error-contained.';
    const report = {
      ...EMPTY_BOOT,
      console: [{ level: 'error', text: `${SB107} TypeError: x is null\n    at row.ts:3` }],
    };
    const { findings } = bootFindings(report as BootReport, lookup);
    expect(findings).toEqual([
      {
        code: 'SB107',
        message: `${SB107} TypeError: x is null`,
        fix: `${REWRITES.SB107} \`npx --no statebloom-help SB107\` prints the details.`,
      },
    ]);
  });

  it('fails on console.error, notes an uncoded warning, and points at the help command without a rewrite', () => {
    const { findings, notes } = consoleFindings(
      [
        { level: 'error', text: 'TypeError: x is undefined\n    at app.ts:3' },
        { level: 'warn', text: 'deprecated option' },
        { level: 'warn', text: '[SB999] future code' },
      ],
      lookup
    );
    expect(findings.map((finding) => finding.message)).toEqual([
      'console.error while the app started: TypeError: x is undefined',
      '[SB999] future code',
    ]);
    expect(findings[1]?.fix).toBe('`npx --no statebloom-help SB999` prints the details.');
    expect(notes).toEqual(['console.warn: deprecated option']);
  });

  it('reports a module that threw while loading and an element nothing registered', () => {
    const { findings, notExercised } = bootFindings(
      {
        ...EMPTY_BOOT,
        loadErrors: [{ src: '/src/app.ts', error: 'Error: boom\n    at /src/app.ts:4:9' }],
        skippedScripts: ['https://cdn.example/legacy.js'],
        unregistered: ['sb-todo-veiw'],
      },
      lookup
    );
    expect(findings.map((finding) => [finding.location, finding.message])).toEqual([
      ['/src/app.ts', 'loading /src/app.ts threw: Error: boom'],
      [
        '<sb-todo-veiw>',
        '[SB101] <sb-todo-veiw> is in the page, and no custom element is registered for it.',
      ],
    ]);
    expect(findings[0]?.file).toBe('src/app.ts');
    expect(findings[1]).toMatchObject({ code: 'SB101', selector: 'sb-todo-veiw' });
    expect(findings[1]?.fix).toContain(REWRITES.SB101);
    expect(notExercised).toEqual([
      "boot: https://cdn.example/legacy.js was not loaded (only scripts in the app's own files are)",
    ]);
  });

  it('does not report an unregistered element twice when the app already logged SB101 for it', () => {
    const { findings } = bootFindings(
      {
        ...EMPTY_BOOT,
        console: [
          { level: 'warn', text: '[SB101] <sb-x> is in the DOM but no element is defined for it.' },
        ],
        unregistered: ['sb-x'],
      },
      lookup
    );
    expect(findings).toHaveLength(1);
  });
});

describe('a11y rung', () => {
  it('turns an axe violation into the element, the rule and what to resolve', () => {
    const [finding] = axeFindings([
      {
        id: 'label',
        help: 'Form elements must have labels',
        helpUrl: 'https://dequeuniversity.com/rules/axe/4.14/label?application=axeAPI',
        nodes: [
          {
            target: 'input',
            failureSummary:
              'Fix any of the following:\n  Element does not have an implicit (wrapped) <label>\n  Element does not have an explicit <label>\n  aria-label attribute does not exist or is empty',
          },
        ],
      },
    ]);
    expect(finding).toEqual({
      rule: 'label',
      selector: 'input',
      location: 'input',
      message: 'axe label: Form elements must have labels',
      fix:
        'Resolve any one of: Element does not have an implicit (wrapped) <label>; Element does not have an explicit <label>; aria-label attribute does not exist or is empty. ' +
        'See https://dequeuniversity.com/rules/axe/4.14/label?application=axeAPI',
    });
  });

  it('keeps axe\'s "all of" and "any of" groups apart (the browser rung\'s contrast check)', () => {
    const [finding] = axeFindings([
      {
        id: 'color-contrast',
        help: 'Elements must meet minimum color contrast ratio thresholds',
        helpUrl: 'https://dequeuniversity.com/rules/axe/4.14/color-contrast?application=axeAPI',
        nodes: [
          {
            target: 'main > p',
            failureSummary:
              'Fix any of the following:\n  Element has insufficient color contrast of 1.26 (foreground color: #777777, background color: #888888). Expected contrast ratio of 4.5:1',
          },
        ],
      },
    ]);
    expect(finding?.fix).toBe(
      'Resolve any one of: Element has insufficient color contrast of 1.26 (foreground color: #777777, background color: #888888). Expected contrast ratio of 4.5:1. ' +
        'See https://dequeuniversity.com/rules/axe/4.14/color-contrast?application=axeAPI'
    );
  });
});

describe('the report', () => {
  const pass = (name: RungResult['name']): RungResult => ({
    name,
    rerun: `check ${name}`,
    findings: [],
    notes: [],
    notExercised: [],
    status: 'pass',
  });

  it('prints the failing rung with each fix, marks later rungs as not run, and lists what was not exercised', () => {
    const lines = formatReport([
      pass('typecheck'),
      {
        ...pass('lint'),
        status: 'fail',
        findings: [{ location: 'src/a.ts:3', message: '[SB201] bare signal', fix: 'Call it.' }],
        notExercised: ['lint: oxlint is not installed'],
      },
      { ...pass('boot'), rerun: '', status: 'not-run' },
    ]);
    expect(lines).toEqual([
      'statebloom-verify',
      '  pass  typecheck  check typecheck',
      '  FAIL  lint       1 problem  (check lint)',
      '        src/a.ts:3  [SB201] bare signal',
      '          Fix: Call it.',
      '  ----  boot       not run: stopped at lint',
      '',
      'Not exercised:',
      '  - lint: oxlint is not installed',
      expect.stringContaining('a11y: keyboard operation'),
      expect.stringContaining('a11y: focus order'),
      expect.stringContaining('opens on interaction'),
      expect.stringContaining('a11y: routes'),
      expect.stringContaining('alt text'),
      '',
      'statebloom-verify: failed at lint',
    ]);
  });

  it('lists each accessibility area no rung exercises, with a manual check, on a passing run', () => {
    const lines = formatReport([pass('typecheck'), pass('a11y')]);
    const listed = lines.slice(lines.indexOf('Not exercised:') + 1, -2);
    for (const area of ['keyboard', 'focus order', 'opens on interaction', 'routes', 'alt text']) {
      expect(listed).toContainEqual(expect.stringMatching(new RegExp(`${area}.*\\. By hand: \\S`)));
    }
    expect(lines.at(-1)).toBe('statebloom-verify: ok');
  });

  it('ends with ok when nothing failed, skipped rungs included', () => {
    const lines = formatReport([
      pass('typecheck'),
      { ...pass('browser'), status: 'skipped', notExercised: ['browser: not requested'] },
    ]);
    expect(lines.at(-1)).toBe('statebloom-verify: ok');
    expect(lines).toContain('  skip  browser    check browser');
  });

  it('takes an area that a run exercised off the list, and keeps the wording of names', () => {
    const listed = (done: Parameters<typeof handChecksAfter>[0]) =>
      formatReport([{ ...pass('browser'), handChecks: handChecksAfter(done) }]).join('\n');
    const all = listed({ hasRoutes: true, overlays: true, walked: true });
    expect(all).not.toContain('focus order and visible focus');
    expect(all).not.toContain('content that opens on interaction');
    expect(all).toContain('a11y: the keys inside each control');
    expect(all).toContain('a11y: whether alt text and accessible names say the right thing');
    const none = listed({ hasRoutes: false, overlays: false, walked: false });
    expect(none).toBe(formatReport([pass('browser')]).join('\n'));
  });

  it('gives the same results as data, with the checks left to a person', () => {
    const results: RungResult[] = [
      pass('typecheck'),
      {
        ...pass('lint'),
        status: 'fail',
        findings: [
          {
            code: 'SB201',
            file: 'src/a.ts',
            line: 3,
            location: 'src/a.ts:3',
            message: 'm',
            fix: 'f',
          },
        ],
        notes: ['a warning'],
        notExercised: ['lint: oxlint is not installed'],
      },
      { ...pass('boot'), rerun: '', status: 'not-run' },
    ];
    const document = toVerifyDocument(results);
    expect(document).toMatchObject({ version: 1, ok: false, failedAt: 'lint' });
    expect(document.steps[1]).toEqual({
      name: 'lint',
      status: 'fail',
      rerun: 'check lint',
      findings: [{ code: 'SB201', file: 'src/a.ts', line: 3, message: 'm', fix: 'f' }],
      notes: ['a warning'],
      notExercised: ['lint: oxlint is not installed'],
    });
    expect(document.steps[2]).not.toHaveProperty('rerun');
    const listed = formatReport(results);
    expect(document.handChecks).toHaveLength(5);
    for (const { area, check } of document.handChecks) {
      expect(listed).toContain(`  - a11y: ${area}. By hand: ${check}`);
    }
    expect(toVerifyDocument([pass('typecheck')])).toMatchObject({ ok: true });
    expect(toVerifyDocument([pass('typecheck')])).not.toHaveProperty('failedAt');
  });
});

describe('arguments', () => {
  it('reads --browser, --json and --root, and rejects anything else', () => {
    expect(parseVerifyArgs(['--json'], '/work')).toEqual({
      browser: false,
      json: true,
      root: '/work',
    });
    expect(parseVerifyArgs(['--browser', '--root', 'app'], '/work')).toEqual({
      browser: true,
      root: '/work/app',
    });
    expect(parseVerifyArgs([], '/work')).toEqual({ browser: false, root: '/work' });
    expect(parseVerifyArgs(['--fast'], '/work')).toBe(
      'statebloom-verify: unknown argument "--fast"'
    );
  });
});
