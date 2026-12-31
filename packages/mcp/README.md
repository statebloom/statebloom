# @statebloom/mcp

An [MCP](https://modelcontextprotocol.io/) server for a StateBloom project. It gives a coding agent the lookups of
`statebloom-help` where it has no terminal, as in a chat application or some editors. An agent with a terminal can
run `npx --no statebloom-help` and needs no server.

```bash
npm install -D @statebloom/mcp
```

A project made with `npm create statebloom` has it, with the configuration below.

## Tools

| Tool                | Answers with                                                                      |
| ------------------- | --------------------------------------------------------------------------------- |
| `lookup_export`     | the kind, signature, import path and docs link of an export, or the closest names |
| `lookup_diagnostic` | the title and the rewrite of a code such as `SB201`                               |
| `list_diagnostics`  | every code with its title and rewrite                                             |
| `search_exports`    | the exports whose name or description has a word, such as `listbox`: at most ten  |
| `dev_snapshot`      | the renders with their causes, the signal graph and the intents of a running page |

Each answer of the first four is the JSON document that `statebloom-help --json` prints. The README of `@statebloom/view` lists its
[fields](https://github.com/statebloom/statebloom/blob/main/packages/view/README.md#json-output-of-statebloom-help).

`dev_snapshot` reads a page that is open in a browser on the Vite dev server, by default the one at
`http://localhost:5173`. Pass another address of this computer as `url`, and the name of a signal as `signal` to get the
graph around it. The answer is `page`, the path of the page, and `snapshot`, whose
[fields](https://docs.statebloom.dev/agent-tools/#snapshot) are those of `devSnapshot()`. It has no value of a signal. The dev
server needs the plugin of `@statebloom/vite-plugin`, and renders are measured only in a page that calls
`installStatebloomDevtools()` of `@statebloom/devtools`.

The server reads the `@statebloom/view` that is installed in the project, so the lookups match that version. It
connects to nothing but the dev server on this computer, and changes no file.

## Configuration

A client starts the server in the directory of the project.

Claude Code reads `.mcp.json` in the project, and asks once whether to trust it:

```json
{
  "mcpServers": {
    "statebloom": {
      "command": "node",
      "args": ["node_modules/@statebloom/mcp/bin/statebloom-mcp.mjs"]
    }
  }
}
```

VS Code reads `.vscode/mcp.json`:

```json
{
  "servers": {
    "statebloom": {
      "type": "stdio",
      "command": "node",
      "args": ["node_modules/@statebloom/mcp/bin/statebloom-mcp.mjs"]
    }
  }
}
```

Any other client that starts a server over stdio takes the same command and argument. When its working directory is
not the project, give it the absolute path of the project as the working directory.
