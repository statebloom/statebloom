// The server as a client meets it: started from its bin in a project directory, over stdio. The project's
// `@statebloom/view` is the built help command with an export index of two entries, since the real index is
// generated and a fresh clone has none.
import { spawnSync } from 'node:child_process';
import { cpSync, mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { Client } from '@modelcontextprotocol/client';
import { StdioClientTransport } from '@modelcontextprotocol/client/stdio';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

const BIN = fileURLToPath(new URL('../bin/statebloom-mcp.mjs', import.meta.url));
const VIEW = fileURLToPath(new URL('../node_modules/@statebloom/view/', import.meta.url));

const record = (name: string, summary: string) => ({
  docs: `https://docs.statebloom.dev/api/view/#${name.toLowerCase()}`,
  importPath: '@statebloom/view',
  kind: 'function',
  name,
  signature: `function ${name}(): void`,
  summary,
});

let project: string;
let view: string;
let client: Client;

async function connect(cwd: string): Promise<Client> {
  const connected = new Client({ name: 'test', version: '0.0.0' });
  await connected.connect(
    new StdioClientTransport({ args: [BIN], command: process.execPath, cwd, stderr: 'inherit' })
  );
  return connected;
}

async function call(name: string, args: Record<string, unknown> = {}) {
  const result = await client.callTool({ arguments: args, name });
  const [content] = result.content as { text: string }[];
  return { isError: result.isError === true, text: content?.text ?? '' };
}

/** What `statebloom-help --json` prints in the same project. */
const printed = (query: string): unknown =>
  JSON.parse(
    spawnSync(process.execPath, [join(view, 'bin/statebloom-help.mjs'), '--json', query], {
      encoding: 'utf8',
    }).stdout
  );

beforeAll(async () => {
  project = realpathSync(mkdtempSync(join(tmpdir(), 'statebloom-mcp-')));
  view = join(project, 'node_modules/@statebloom/view');
  mkdirSync(join(view, 'dist'), { recursive: true });
  for (const file of [
    'package.json',
    'bin/statebloom-help.mjs',
    'dist/help-cli.js',
    'dist/diagnostic-registry.js',
    'removed-exports.json',
  ]) {
    cpSync(join(VIEW, file), join(view, file));
  }
  writeFileSync(
    join(view, 'help-exports.json'),
    JSON.stringify({
      exports: [
        record('signal', 'Creates a reactive cell.'),
        record('readonly', 'A view of a signal that cannot be written.'),
      ],
    })
  );
  client = await connect(project);
});

afterAll(async () => {
  await client.close();
  rmSync(project, { force: true, recursive: true });
});

describe('statebloom-mcp', () => {
  it('lists a tool for each lookup', async () => {
    const { tools } = await client.listTools();
    expect(tools.map(({ name }) => name).toSorted()).toEqual([
      'list_diagnostics',
      'lookup_diagnostic',
      'lookup_export',
      'search_exports',
    ]);
  });

  it('answers a code and an export as statebloom-help --json does', async () => {
    const code = JSON.parse((await call('lookup_diagnostic', { code: 'SB201' })).text);
    expect(code).toEqual(printed('SB201'));
    expect(code.diagnostics[0].rewrite).toContain('Write ${count()} instead of ${count}');
    const found = JSON.parse((await call('lookup_export', { name: 'signal' })).text);
    expect(found).toEqual(printed('signal'));
    expect(found.exports).toMatchObject([{ importPath: '@statebloom/view', name: 'signal' }]);
    expect(JSON.parse((await call('list_diagnostics')).text)).toEqual(printed('--list'));
  });

  it('gives the closest names for an unknown export, and no error', async () => {
    const { isError, text } = await call('lookup_export', { name: 'signl' });
    expect(isError).toBe(false);
    expect(JSON.parse(text)).toMatchObject({ match: 'none', suggestions: ['signal'] });
  });

  it('searches names first, then descriptions', async () => {
    const { exports } = JSON.parse((await call('search_exports', { text: 'Signal' })).text);
    expect(exports.map(({ name }: { name: string }) => name)).toEqual(['signal', 'readonly']);
    const none = JSON.parse((await call('search_exports', { text: 'listbox' })).text);
    expect(none).toMatchObject({ exports: [], match: 'none' });
  });

  it('refuses an argument that the command would read as an option', async () => {
    expect((await call('lookup_export', { name: '--help' })).isError).toBe(true);
  });

  it('says what to do in a directory without StateBloom', async () => {
    const empty = mkdtempSync(join(tmpdir(), 'statebloom-mcp-empty-'));
    const other = await connect(empty);
    try {
      const result = await other.callTool({
        arguments: { code: 'SB201' },
        name: 'lookup_diagnostic',
      });
      expect(result.isError).toBe(true);
      expect(JSON.stringify(result.content)).toContain('@statebloom/view is not installed');
    } finally {
      await other.close();
      rmSync(empty, { force: true, recursive: true });
    }
  });
});
