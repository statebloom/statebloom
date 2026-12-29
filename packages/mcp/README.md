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

Each answer is the JSON document that `statebloom-help --json` prints. The README of `@statebloom/view` lists its
[fields](https://github.com/statebloom/statebloom/blob/main/packages/view/README.md#json-output-of-statebloom-help).

The server reads the `@statebloom/view` that is installed in the project, so the answers match that version. It
sends nothing over the network and changes no file.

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
