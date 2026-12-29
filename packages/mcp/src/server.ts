// `statebloom-mcp`: the lookups of `statebloom-help` as an MCP server over stdio, for an agent that has no
// terminal. Each lookup returns the JSON document that `statebloom-help --json` prints, from the project's own
// installed `@statebloom/view` (project.ts), so the answers match the installed version and need no network. `dev_snapshot`
// reads a page that runs on the dev server of this computer.
//
// Not exported from the package; `bin/statebloom-mcp.mjs` is the one caller. stdout carries the protocol, so
// nothing here may print.
import { readFileSync } from 'node:fs';
import { McpServer } from '@modelcontextprotocol/server';
import { z } from 'zod';
import { devSnapshot, help, searchExports } from './project.js';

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
  server.registerTool(
    'dev_snapshot',
    {
      annotations: READ_ONLY,
      description:
        'What a page of the running dev server did: how often each component rendered and what caused its last render, ' +
        'which signals depend on which, and the intents and conflicts of its stores. It has no value of a signal. The page ' +
        'has to be open in a browser. Renders are measured only in a page that calls installStatebloomDevtools(), and ' +
        'stores are those given to it.',
      inputSchema: z.object({
        signal: z
          .string()
          .optional()
          .describe(
            'The name of a signal: the graph is then all it depends on and all that depends on it.'
          ),
        url: z
          .url({ hostname: /^(?:localhost|127\.0\.0\.1|\[::1\])$/, protocol: /^https?$/ })
          .default('http://localhost:5173')
          .describe('The address the dev server printed, on this computer.'),
      }),
      title: 'Read what the running page did',
    },
    async ({ signal, url }) => answer(await devSnapshot(url, signal))
  );
  return server;
}
