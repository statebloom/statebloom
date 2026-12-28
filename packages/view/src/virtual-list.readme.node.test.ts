// The README's sample for counting and resolving a reported selection: it compiles as an application would
// compile it, and gives the right answer for each form of the report. In Node, for the compiler.
import { readFileSync } from 'node:fs';
import { stripTypeScriptTypes } from 'node:module';
import { ScriptTarget } from 'typescript/ast';
import { createFileSystemLayer } from 'typescript/fs';
import {
  API,
  flattenDiagnosticMessage,
  ModuleKind,
  ModuleResolutionKind,
  type RawCompilerOptions,
} from 'typescript/sync';
import { describe, expect, it } from 'vitest';
import type { SelectionChangeDetail } from './grid-view.js';

const SRC = decodeURIComponent(new URL('.', import.meta.url).pathname);
const readme = readFileSync(new URL('../README.md', import.meta.url), 'utf8');
const section = readme.split('\n## Grid selection by row identity\n')[1]?.split('\n## ')[0] ?? '';
const sample = /^```ts\n([\s\S]*?)^```$/m.exec(section)?.[1] ?? '';

function typeCheck(text: string): string[] {
  const path = `${SRC}readme-application/selection.ts`;
  const compilerOptions: RawCompilerOptions = {
    exactOptionalPropertyTypes: true,
    lib: ['lib.esnext.d.ts', 'lib.dom.d.ts', 'lib.dom.iterable.d.ts'],
    module: ModuleKind.ESNext,
    moduleResolution: ModuleResolutionKind.Bundler,
    noEmit: true,
    paths: { '@statebloom/view/virtual-list': [`${SRC}virtual-list-entry.ts`] },
    skipLibCheck: true,
    strict: true,
    target: ScriptTarget.ES2022,
    types: ['node'],
  };
  const api = new API();
  try {
    const [program] = api.createSnapshot({
      createPrograms: [{ compilerOptions, rootFiles: [path] }],
      fileSystem: createFileSystemLayer([[path, text]]),
    }).operation.createdPrograms;
    if (program.getSourceFile(path) === undefined) return [`${path} was not compiled`];
    return [...program.getSyntacticDiagnostics(path), ...program.getSemanticDiagnostics(path)].map(
      (d) => flattenDiagnosticMessage(d, '\n')
    );
  } finally {
    api.close();
  }
}

interface Sample {
  countSelected(detail: SelectionChangeDetail, total: number): number;
  selectedIds(detail: SelectionChangeDetail, result: readonly string[]): string[];
}

describe('the README sample for a reported selection', () => {
  it('type-checks, and would not with a field that is not there', () => {
    expect(typeCheck(sample)).toEqual([]);
    expect(typeCheck(sample.replaceAll('pending', 'waiting'))).not.toEqual([]);
  });

  it('counts and resolves a range that is partly loaded, and a select-all', async () => {
    const code = stripTypeScriptTypes(sample);
    const { countSelected, selectedIds }: Sample = await import(
      /* @vite-ignore */ `data:text/javascript,${encodeURIComponent(code)}`
    );
    const result = Array.from({ length: 10 }, (_, i) => `t${i}`);
    const range: SelectionChangeDetail = {
      ids: ['t3', 't4'],
      pending: [
        { end: 3, start: 1 },
        { end: 7, start: 5 },
      ],
      ranks: [3, 4],
      rows: [{}],
    };
    expect(countSelected(range, 10)).toBe(6);
    expect(selectedIds(range, result).sort()).toEqual(['t1', 't2', 't3', 't4', 't5', 't6']);
    const all: SelectionChangeDetail = {
      ...range,
      all: {
        except: ['t0', 't9'],
        pending: [
          { end: 3, start: 1 },
          { end: 7, start: 6 },
        ],
      },
      pending: [],
    };
    expect(countSelected(all, 10)).toBe(5);
    expect(selectedIds(all, result)).toEqual(['t3', 't4', 't5', 't7', 't8']);
  });
});
