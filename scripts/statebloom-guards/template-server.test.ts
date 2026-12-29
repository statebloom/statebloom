// The language server of `statebloom-template-check`, driven over its stdin and stdout as an editor does.
import { type ChildProcess, spawn } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { checkTemplates } from '../../packages/template-check/src/check.mjs';
import { REPO_ROOT } from './lib.mjs';

const BIN = join(REPO_ROOT, 'packages/template-check/bin/statebloom-template-check.mjs');

interface Diagnostic {
  code: string;
  message: string;
  range: { end: { character: number; line: number }; start: { character: number; line: number } };
}
interface Message {
  id?: number;
  method?: string;
  params?: { diagnostics: Diagnostic[]; uri: string };
  result?: unknown;
}

let project: string;
let server: ChildProcess;
let received: Message[];

beforeEach(() => {
  mkdirSync(join(REPO_ROOT, '.cache'), { recursive: true });
  project = mkdtempSync(join(REPO_ROOT, '.cache/template-server-test-'));
  mkdirSync(join(project, 'src'));
  writeFileSync(
    join(project, 'tsconfig.json'),
    JSON.stringify({
      exclude: [],
      extends: '../../scripts/statebloom-guards/templates/tsconfig.json',
      include: ['src/**/*.ts'],
    })
  );
  received = [];
  server = spawn(process.execPath, [BIN, '--lsp']);
  let output = Buffer.alloc(0);
  server.stdout!.on('data', (chunk: Buffer) => {
    output = Buffer.concat([output, chunk]);
    for (;;) {
      const [header, length] =
        /^Content-Length: (\d+)\r\n\r\n/.exec(output.toString('latin1')) ?? [];
      if (header === undefined || output.length < header.length + Number(length)) return;
      const end = header.length + Number(length);
      received.push(JSON.parse(output.toString('utf8', header.length, end)) as Message);
      output = output.subarray(end);
    }
  });
});
afterEach(() => {
  server.kill();
  rmSync(project, { force: true, recursive: true });
});

const send = (message: object) => {
  const body = Buffer.from(JSON.stringify({ jsonrpc: '2.0', ...message }));
  // In two pieces, since a pipe keeps no message together.
  server.stdin!.write(`Content-Length: ${body.length}\r\n\r\n`);
  server.stdin!.write(body.subarray(0, 10));
  server.stdin!.write(body.subarray(10));
};
const uriOf = (path: string) => pathToFileURL(join(project, path)).href;
const write = (path: string, text: string) => {
  writeFileSync(join(project, path), text);
  return text;
};
const open = (path: string, text: string) =>
  send({
    method: 'textDocument/didOpen',
    params: { textDocument: { languageId: 'typescript', text, uri: uriOf(path), version: 1 } },
  });
const change = (path: string, text: string) =>
  send({
    method: 'textDocument/didChange',
    params: { contentChanges: [{ text }], textDocument: { uri: uriOf(path), version: 2 } },
  });
const published = (path: string) =>
  received.filter(
    ({ method, params }) =>
      method === 'textDocument/publishDiagnostics' && params?.uri === uriOf(path)
  );
const shown = (path: string) => published(path).at(-1)?.params?.diagnostics;
const eventually = (assert: () => void) => vi.waitFor(assert, { interval: 20, timeout: 20_000 });

const template = (markup: string) =>
  `import { html } from '@statebloom/view';\nexport const a = html\`${markup}\`;\n`;

it('reports what is typed, before it is saved, in the words of the command', async () => {
  const right = write('src/a.ts', template('<p>é</p>\n  <p title="x"></p>'));
  open('src/a.ts', right);
  const wrong = template('<p>é</p>\n  <p titel="x"></p>');
  change('src/a.ts', wrong);
  await eventually(() => expect(shown('src/a.ts')).toHaveLength(1));
  const [diagnostic] = shown('src/a.ts')!;
  expect(diagnostic!.range).toEqual({
    end: { character: 10, line: 2 },
    start: { character: 5, line: 2 },
  });
  // The file on disk is still right.
  expect(readFileSync(join(project, 'src/a.ts'), 'utf8')).toBe(right);
  change('src/a.ts', right);
  await eventually(() => expect(shown('src/a.ts')).toEqual([]));

  write('src/a.ts', wrong);
  const [finding] = checkTemplates(join(project, 'tsconfig.json')).findings;
  expect(diagnostic).toMatchObject({ code: finding!.rule, message: finding!.message });
});

it('keeps what it found while a line is half written', async () => {
  const wrong = write('src/a.ts', template('<p titel="x"></p>'));
  open('src/a.ts', wrong);
  await eventually(() => expect(shown('src/a.ts')).toHaveLength(1));
  change('src/a.ts', `${wrong}const = `);
  await eventually(() =>
    expect(received.some(({ method }) => method === 'window/logMessage')).toBe(true)
  );
  expect(published('src/a.ts')).toHaveLength(1);
});

it('reports in a file that is not open, and takes a finding back after a change on disk', async () => {
  write('src/b.ts', template('<p titel="x"></p>'));
  open('src/a.ts', write('src/a.ts', template('<p></p>')));
  await eventually(() => expect(shown('src/b.ts')).toHaveLength(1));
  write('src/b.ts', template('<p></p>'));
  send({ method: 'workspace/didChangeWatchedFiles', params: { changes: [] } });
  await eventually(() => expect(shown('src/b.ts')).toEqual([]));
});

it('ends when the editor says so, and answers a request it does not know', async () => {
  send({ id: 1, method: 'initialize', params: {} });
  send({ id: 2, method: 'textDocument/hover', params: {} });
  send({ id: 3, method: 'shutdown' });
  await eventually(() =>
    expect(received).toEqual([
      expect.objectContaining({ id: 1, result: expect.anything() }),
      expect.objectContaining({ id: 2, error: expect.anything() }),
      expect.objectContaining({ id: 3, result: null }),
    ])
  );
  const ended = new Promise((resolve) => server.once('exit', resolve));
  send({ method: 'exit' });
  expect(await ended).toBe(0);
});
