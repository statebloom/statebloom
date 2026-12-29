// @vitest-environment node
// Node only: tests a command-line tool.
import { describe, expect, it } from 'vitest';
import { DIAGNOSTICS } from './diagnostic-registry.js';
import { type ExportRecord, type HelpDocument, runHelp } from './help-cli.js';

const EXPORTS: readonly ExportRecord[] = [
  {
    docs: 'https://docs.statebloom.dev/api/view/#signal',
    importPath: '@statebloom/view',
    kind: 'function',
    level: 'core',
    name: 'signal',
    signature: 'function signal<T>(initial: T): Signal<T>',
    summary: 'Creates a reactive cell.',
  },
  {
    docs: 'https://docs.statebloom.dev/api/view/#signalstate',
    importPath: '@statebloom/view',
    kind: 'type',
    name: 'SignalState',
    signature: 'type SignalState = number',
    summary: '',
  },
];

function run(argv: readonly string[], index: readonly ExportRecord[] | 'none' = EXPORTS) {
  const out: string[] = [];
  const err: string[] = [];
  const code = runHelp(
    argv,
    { err: (l) => err.push(l), out: (l) => out.push(l) },
    index === 'none' ? undefined : index
  );
  return { code, err: err.join('\n'), out: out.join('\n') };
}

describe('statebloom-help', () => {
  it('resolves a diagnostic code to its rewrite and docs link', () => {
    const result = run(['SB201']);
    expect(result.code).toBe(0);
    expect(result.out).toContain('Bare signal read in a template interpolation');
    expect(result.out).toContain('Write ${count()} instead of ${count}');
    expect(result.out).toContain('https://docs.statebloom.dev/diagnostics/#bare-signal-read');
  });

  it('resolves every registered code, without an export index', () => {
    for (const entry of DIAGNOSTICS) {
      const result = run([entry.code.toLowerCase()], 'none');
      expect(result.code, entry.code).toBe(0);
      expect(result.out).toContain(entry.url);
    }
  });

  it('resolves an export to its kind, signature, import path and docs link', () => {
    const result = run(['signal']);
    expect(result.code).toBe(0);
    expect(result.out).toContain('signal  (function, from @statebloom/view)');
    expect(result.out).toContain('Creates a reactive cell.');
    expect(result.out).toContain('function signal<T>(initial: T): Signal<T>');
    expect(result.out).toContain('https://docs.statebloom.dev/api/view/#signal');
    expect(result.out).not.toContain('SignalState');
  });

  it('prints the import of an advanced export, and says that the root does not have it', () => {
    const table: ExportRecord = {
      docs: 'https://docs.statebloom.dev/api/view/table/#tableoptions',
      importPath: '@statebloom/view/table',
      kind: 'interface',
      level: 'advanced',
      name: 'TableOptions',
      signature: 'interface TableOptions<Row>',
      summary: '',
    };
    const result = run(['TableOptions'], [...EXPORTS, table]);
    expect(result.out).toContain("import type { TableOptions } from '@statebloom/view/table';");
    expect(result.out).toContain('advanced. @statebloom/view itself does not export it.');
    const core = run(['signal']).out;
    expect(core).toContain("import { signal } from '@statebloom/view';");
    expect(core).toContain('Level: core.');
  });

  it('falls back to a case-insensitive export match', () => {
    expect(run(['SIGNALSTATE']).out).toContain('SignalState  (type');
  });

  it('exits non-zero on an unknown name, with a hint and close matches', () => {
    const result = run(['signl']);
    expect(result.code).toBe(1);
    expect(result.out).toBe('');
    expect(result.err).toContain('no diagnostic code or export named "signl"');
    expect(result.err).toContain('Did you mean: signal?');
    expect(result.err).toContain('statebloom-help --list');
  });

  it('resolves a concept word to the exports whose description mentions it', () => {
    const roving: ExportRecord = {
      docs: 'https://docs.statebloom.dev/api/view/controllers/#rovingtabindexcontroller',
      importPath: '@statebloom/view/controllers',
      kind: 'class',
      name: 'RovingTabindexController',
      signature: 'class RovingTabindexController',
      summary: 'Manages roving-tabindex focus (arrow-key navigation) over items as a listbox.',
    };
    const result = run(['listbox'], [...EXPORTS, roving]);
    expect(result.code).toBe(0);
    expect(result.out).toContain(
      'RovingTabindexController  (class, from @statebloom/view/controllers)'
    );
    expect(result.out).not.toContain('signal  (function');
  });

  describe('with --json', () => {
    const json = (argv: readonly string[], index?: readonly ExportRecord[] | 'none') => {
      const { code, err, out } = run(['--json', ...argv], index);
      return { answer: JSON.parse(out) as HelpDocument, code, err };
    };

    it('prints the facts of a code', () => {
      const { answer, code } = json(['SB201']);
      expect(code).toBe(0);
      expect(answer).toMatchObject({ version: 1, query: 'SB201', match: 'exact', exports: [] });
      expect(answer.diagnostics).toEqual([
        {
          code: 'SB201',
          title: 'Bare signal read in a template interpolation',
          rewrite: expect.stringContaining('Write ${count()} instead of ${count}'),
          url: 'https://docs.statebloom.dev/diagnostics/#bare-signal-read',
          name: expect.any(String),
        },
      ]);
    });

    it('prints the record of an export, and finds one by its description', () => {
      expect(json(['signal']).answer).toMatchObject({ match: 'exact', exports: [EXPORTS[0]] });
      expect(json(['reactive']).answer).toMatchObject({
        match: 'description',
        exports: [EXPORTS[0]],
      });
    });

    it('says how many matches it left out', () => {
      const many = Array.from({ length: 7 }, (_, i) => ({
        ...(EXPORTS[0] as ExportRecord),
        name: `cell${i}`,
      }));
      const { answer } = json(['reactive'], many);
      expect(answer.exports).toHaveLength(5);
      expect(answer.omitted).toBe(2);
    });

    it('prints an empty answer with suggestions for an unknown name, and exits as without it', () => {
      const { answer, code, err } = json(['signl']);
      expect(code).toBe(1);
      expect(err).toContain('no diagnostic code or export');
      expect(answer).toEqual({
        version: 1,
        query: 'signl',
        match: 'none',
        diagnostics: [],
        exports: [],
        suggestions: ['signal'],
      });
      expect(json(['signal'], 'none')).toMatchObject({ code: 1, answer: { match: 'none' } });
    });

    it('lists every code', () => {
      const { answer, code } = json(['--list']);
      expect(code).toBe(0);
      expect(answer.match).toBe('list');
      expect(answer.diagnostics).toHaveLength(DIAGNOSTICS.length);
    });
  });

  it('says so when an export is asked for but the install has no index', () => {
    const result = run(['signal'], 'none');
    expect(result.code).toBe(1);
    expect(result.err).toContain('help-exports.json');
  });

  it('lists every code, and shows usage with exit 2 when called without a name', () => {
    const list = run(['--list']);
    expect(list.code).toBe(0);
    expect(list.out.split('\n')).toHaveLength(DIAGNOSTICS.length);
    const bare = run([]);
    expect(bare.code).toBe(2);
    expect(bare.err).toContain('Usage: statebloom-help');
    expect(run(['--help']).code).toBe(0);
  });
});
