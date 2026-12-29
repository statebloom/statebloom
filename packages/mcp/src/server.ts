// `statebloom-mcp`: the lookups of `statebloom-help` as an MCP server over stdio, for an agent that has no
// terminal. Each tool returns the JSON document that `statebloom-help --json` prints, from the project's own
// installed `@statebloom/view` (project.ts), so the answers match the installed version and need no network.
//
// Not exported from the package; `bin/statebloom-mcp.mjs` is the one caller. stdout carries the protocol, so
// nothing here may print.
import { readFileSync } from 'node:fs';
import { McpServer } from '@modelcontextprotocol/server';
import { z } from 'zod';
import { help, searchExports } from './project.js';

const { version } = JSON.parse(
  readFileSync(new URL('../package.json', import.meta.url), 'utf8')
) as { version: string };

const READ_ONLY = { openWorldHint: false, readOnlyHint: true };

const answer = (text: string) => ({ content: [{ text, type: 'text' as const }] });

/** The server for the project at `root`. */
export function createServer(root: string): McpServer {
  const server = new McpServer(
    { name: 'statebloom', version },
    {
      instructions:
        'Answers from the StateBloom packages installed in this project. Before you write code that uses an ' +
        'export of @statebloom/*, look it up. When a message has a code such as SB201, look that up for the rewrite.',
    }
  );
  server.registerTool(
    'lookup_export',
    {
      annotations: READ_ONLY,
      description:
        'The kind, signature, import path and docs link of an export of the installed @statebloom packages. ' +
        'An unknown name gives the closest names.',
      inputSchema: z.object({
        name: z
          .string()
          .regex(/^[\w$]+$/)
          .describe('The name of the export, such as signal or defineView.'),
      }),
      title: 'Look up a StateBloom export',
    },
    async ({ name }) => answer(await help(root, name))
  );
  server.registerTool(
    'lookup_diagnostic',
    {
      annotations: READ_ONLY,
      description: 'What a StateBloom diagnostic code means, and the rewrite that fixes it.',
      inputSchema: z.object({
        code: z
          .string()
          .regex(/^SB\d{3}$/i)
          .describe('The code in brackets before a message, such as SB201.'),
      }),
      title: 'Look up a StateBloom diagnostic',
    },
    async ({ code }) => answer(await help(root, code))
  );
  server.registerTool(
    'list_diagnostics',
    {
      annotations: READ_ONLY,
      description: 'Every StateBloom diagnostic code with its title and rewrite.',
      title: 'List the StateBloom diagnostics',
    },
    async () => answer(await help(root, '--list'))
  );
  server.registerTool(
    'search_exports',
    {
      annotations: READ_ONLY,
      description:
        'The exports of the installed @statebloom packages whose name or description has a word, such as ' +
        'listbox or keyboard. Use it when you know the need and not the name.',
      inputSchema: z.object({
        text: z.string().trim().min(2).describe('A word or a short phrase.'),
      }),
      title: 'Search the StateBloom exports',
    },
    ({ text }) => answer(searchExports(root, text))
  );
  return server;
}
