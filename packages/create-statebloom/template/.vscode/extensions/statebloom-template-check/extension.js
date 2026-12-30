// Shows what `statebloom-template-check` finds in html`...` templates while you type. This is a local
// workspace extension of VS Code: it runs from this directory once you install it from the Extensions
// view, under "Recommended". README.md, "Editor setup and template diagnostics".
//
// It starts the language server of the installed @statebloom/template-check, sends it the text of the
// open TypeScript files, and puts its diagnostics into the editor. The server does all the checking, so a
// new version of the package needs no change here.
const { spawn } = require('node:child_process');
const vscode = require('vscode');

const NAME = 'statebloom-template-check';

/** Calls `receive` with each message in `stream`: a `Content-Length` header, an empty line, JSON. */
function readMessages(stream, receive) {
  let buffer = Buffer.alloc(0);
  stream.on('data', (chunk) => {
    buffer = Buffer.concat([buffer, chunk]);
    for (;;) {
      const headerEnd = buffer.indexOf('\r\n\r\n');
      if (headerEnd === -1) return;
      const start = headerEnd + 4;
      const length = Number(
        /content-length: *(\d+)/i.exec(buffer.toString('ascii', 0, headerEnd))[1]
      );
      if (buffer.length < start + length) return;
      const message = JSON.parse(buffer.toString('utf8', start, start + length));
      buffer = buffer.subarray(start + length);
      receive(message);
    }
  });
}

function toDiagnostic({ code, message, range: { end, start }, source }) {
  const range = new vscode.Range(start.line, start.character, end.line, end.character);
  return Object.assign(new vscode.Diagnostic(range, message, vscode.DiagnosticSeverity.Error), {
    code,
    source,
  });
}

exports.activate = (context) => {
  let command;
  try {
    command = require.resolve(`@statebloom/template-check/bin/${NAME}.mjs`);
  } catch {
    vscode.window.showWarningMessage(
      'Templates are not checked: @statebloom/template-check is not installed. Install the dependencies of this project, then reload the window.'
    );
    return;
  }
  const log = vscode.window.createOutputChannel('StateBloom template check');
  const diagnostics = vscode.languages.createDiagnosticCollection(NAME);
  // The Node.js that VS Code brings along, so that none has to be on its PATH.
  const server = spawn(process.execPath, [command, '--lsp'], {
    env: { ...process.env, ELECTRON_RUN_AS_NODE: '1' },
  });
  server.stderr.on('data', (chunk) => log.append(String(chunk)));
  server.on('error', (error) => log.appendLine(error.message));
  server.on('exit', (code) => {
    log.appendLine(`The server ended with ${code}.`);
    diagnostics.clear();
  });
  server.stdin.on('error', (error) => log.appendLine(error.message));

  const send = (message) => {
    const body = JSON.stringify({ jsonrpc: '2.0', ...message });
    server.stdin.write(`Content-Length: ${Buffer.byteLength(body)}\r\n\r\n${body}`);
  };
  const notify = (method, params) => send({ method, params });
  const isChecked = ({ languageId, uri }) => languageId === 'typescript' && uri.scheme === 'file';
  const open = (document) => {
    if (!isChecked(document)) return;
    const { languageId, uri, version } = document;
    notify('textDocument/didOpen', {
      textDocument: { languageId, text: document.getText(), uri: uri.toString(), version },
    });
  };
  const identify = ({ uri, version }) => ({ uri: uri.toString(), version });

  readMessages(server.stdout, ({ id, method, params }) => {
    if (id !== undefined) {
      // The one request is `initialize`.
      notify('initialized', {});
      for (const document of vscode.workspace.textDocuments) open(document);
    } else if (method === 'textDocument/publishDiagnostics') {
      diagnostics.set(vscode.Uri.parse(params.uri), params.diagnostics.map(toDiagnostic));
    } else if (method === 'window/showMessage') {
      vscode.window.showErrorMessage(params.message);
    } else if (method === 'window/logMessage') log.appendLine(params.message);
  });
  send({ id: 1, method: 'initialize', params: { capabilities: {}, processId: process.pid } });

  // A change outside the editor, such as a switch of the branch.
  const watcher = vscode.workspace.createFileSystemWatcher('**/{src/**/*.ts,tsconfig*.json}');
  const onFiles = () => notify('workspace/didChangeWatchedFiles', { changes: [] });
  context.subscriptions.push(
    diagnostics,
    log,
    watcher,
    watcher.onDidChange(onFiles),
    watcher.onDidCreate(onFiles),
    watcher.onDidDelete(onFiles),
    vscode.workspace.onDidOpenTextDocument(open),
    vscode.workspace.onDidChangeTextDocument(({ contentChanges, document }) => {
      if (contentChanges.length === 0 || !isChecked(document)) return;
      const change = { contentChanges: [{ text: document.getText() }] };
      notify('textDocument/didChange', { ...change, textDocument: identify(document) });
    }),
    vscode.workspace.onDidCloseTextDocument((document) => {
      if (isChecked(document)) {
        notify('textDocument/didClose', { textDocument: identify(document) });
      }
    }),
    { dispose: () => server.kill() }
  );
};
