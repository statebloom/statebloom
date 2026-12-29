// The worker wiring the README shows compiles as an application would compile it: strict, against the
// platform's own `Worker` type.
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
import readme from '../README.md?raw';

const SRC = decodeURIComponent(new URL('.', import.meta.url).pathname);
// Where the examples are compiled: apart from the package's own modules, whose names they may have.
const APP = `${SRC}readme-application/`;
const CORE = '## A store worker\n';

/** The TypeScript examples of the README section under `heading`. */
function examplesOf(heading: string): string[] {
  const section = readme.slice(readme.indexOf(heading) + heading.length).split('\n## ')[0] ?? '';
  return [...section.matchAll(/^```ts\n([\s\S]*?)^```$/gm)].map((match) => match[1] ?? '');
}

// What the examples leave to the application.
const APPLICATION = {
  'store-core.ts': `import type { IntentSubmitPort } from '@statebloom/store';
import type { StoreCore, StoreEvent } from '@statebloom/store/worker';
export declare function createCore(
  emit: (event: StoreEvent) => void,
  submit: IntentSubmitPort<{ title: string }>
): StoreCore;`,
  'app.d.ts': `declare const userId: string;
declare const workspaceId: import('@statebloom/core').WorkspaceId;
declare function startSync(store: import('@statebloom/store').StoreHandle): void;
declare module '*?worker&url' { const url: string; export default url; }`,
};

function typeCheck(examples: Record<string, string>): string[] {
  const files = new Map(
    Object.entries({ ...APPLICATION, ...examples }).map(([name, text]) => [`${APP}${name}`, text])
  );
  const compilerOptions: RawCompilerOptions = {
    exactOptionalPropertyTypes: true,
    lib: ['lib.esnext.d.ts', 'lib.dom.d.ts', 'lib.dom.iterable.d.ts'],
    module: ModuleKind.ESNext,
    moduleResolution: ModuleResolutionKind.Bundler,
    noEmit: true,
    paths: {
      '@statebloom/store': [`${SRC}index.ts`],
      '@statebloom/store/worker': [`${SRC}worker.ts`],
    },
    skipLibCheck: true,
    strict: true,
    target: ScriptTarget.ES2022,
    types: [],
  };
  const api = new API();
  try {
    const [program] = api.createSnapshot({
      createPrograms: [{ compilerOptions, rootFiles: [...files.keys()] }],
      fileSystem: createFileSystemLayer([...files]),
    }).operation.createdPrograms;
    return [...files.keys()].flatMap((path) => {
      if (program.getSourceFile(path) === undefined) return [`${path} was not compiled`];
      return [
        ...program.getSyntacticDiagnostics(path),
        ...program.getSemanticDiagnostics(path),
      ].map((d) => `${path}: ${flattenDiagnosticMessage(d, '\n')}`);
    });
  } finally {
    api.close();
  }
}

describe('the README worker wiring', () => {
  it('type-checks for a complete worker, its page, a page with optimistic rows and a test of the core', () => {
    const examples = examplesOf(CORE);
    expect(examples).toHaveLength(7);
    const [schema = '', worker = '', start = '', page = '', rows = '', optimistic = '', test = ''] =
      examples;
    expect(worker).toContain('createStoreCore({');
    expect(worker).toContain('runStoreCore(');
    expect(
      typeCheck({
        'schema.ts': schema,
        'store.worker.ts': worker,
        'start-store-worker.ts': start,
        'page.ts': page,
        'note-rows.ts': rows,
        'optimistic-page.ts': optimistic,
        'core.test.ts': test,
      })
    ).toEqual([]);
  });

  it('would report an example that does not compile', () => {
    const wrong = `import { runStoreCore } from '@statebloom/store/worker';
runStoreCore('core', () => {});`;
    expect(typeCheck({ 'store.worker.ts': wrong })).toEqual([
      expect.stringContaining("Argument of type 'string' is not assignable"),
    ]);
  });
});
