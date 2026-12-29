// `statebloom-template-check --lsp`: a language server that reports the findings of the check while the
// user types. DESIGN.md, "In the editor", says why it is one.
//
// It speaks the Language Server Protocol over stdin and stdout and has one feature: it publishes
// diagnostics. After a change it waits for a pause, then checks the project of the changed file as the
// command does, with the text of the open documents in place of the files. One check runs at a time.
import { Buffer } from 'node:buffer';
import { existsSync, readFileSync, realpathSync } from 'node:fs';
import { dirname, join, sep } from 'node:path';
import { clearTimeout, setTimeout } from 'node:timers';
import { fileURLToPath, pathToFileURL, URL } from 'node:url';
import { Worker } from 'node:worker_threads';

const NAME = 'statebloom-template-check';
const PAUSE_MS = 200;
const METHOD_NOT_FOUND = -32_601;
const ERROR = 1;
const INFO = 3;
const FULL_TEXT = 1;

/** Calls `receive` with each message in `input`: a `Content-Length` header, an empty line, JSON. */
function readMessages(input, receive) {
  let buffer = Buffer.alloc(0);
  input.on('data', (chunk) => {
    buffer = Buffer.concat([buffer, chunk]);
    for (;;) {
      const headerEnd = buffer.indexOf('\r\n\r\n');
      if (headerEnd === -1) return;
      const start = headerEnd + 4;
      const length = Number(
        /content-length: *(\d+)/i.exec(buffer.toString('ascii', 0, headerEnd))?.[1]
      );
      if (buffer.length < start + length) return;
      const message = JSON.parse(buffer.toString('utf8', start, start + length));
      buffer = buffer.subarray(start + length);
      receive(message);
    }
  });
}

/** The path the check uses for `uri`; `undefined` for a document that is no file of a project. */
function pathOf(uri) {
  if (!uri.startsWith('file:')) return undefined;
  const path = fileURLToPath(uri);
  const real = existsSync(path) ? realpathSync(path) : path;
  return real.split(sep).includes('node_modules') ? undefined : real;
}

/** The nearest tsconfig.json at or above the directory of `file`. */
function configOf(file) {
  for (let dir = dirname(file); ; dir = dirname(dir)) {
    const config = join(dir, 'tsconfig.json');
    if (existsSync(config)) return config;
    if (dirname(dir) === dir) return undefined;
  }
}

/** A finding as a diagnostic. It covers the name or word at its place. The protocol ends a line at fewer
 * characters than `tsc` does, so the place is counted again. */
function diagnosticOf({ code, column, line, message, rule }, source) {
  const tscLines = source.matchAll(/\r\n|[\n\r\u2028\u2029]|$/g);
  let lineStart = 0;
  for (let at = 1; at < line; at++) {
    const { 0: end, index } = tscLines.next().value;
    lineStart = index + end.length;
  }
  const offset = lineStart + column - 1;
  const before = source.slice(0, offset).split(/\r\n|[\n\r]/);
  const start = { line: before.length - 1, character: before.at(-1).length };
  const length = /^[.?@]?[\w$:-]+|^./.exec(source.slice(offset))?.[0].length ?? 0;
  return {
    range: { start, end: { line: start.line, character: start.character + length } },
    severity: ERROR,
    code: code ?? rule,
    source: NAME,
    message,
  };
}

/**
 * @param {import('node:stream').Readable} input
 * @param {import('node:stream').Writable} output
 * @param {() => void} exit called when the editor is done with the server
 */
export function serve(input, output, exit) {
  /** The open documents, by path. */
  const documents = new Map();
  /** The projects to check at the next pause. */
  const waiting = new Set();
  /** The projects seen so far, each with the documents that have findings. */
  const published = new Map();
  let worker;
  let running;
  let timer;
  let shownFailure;

  const send = (message) => {
    const body = Buffer.from(JSON.stringify({ jsonrpc: '2.0', ...message }));
    output.write(`Content-Length: ${body.length}\r\n\r\n`);
    output.write(body);
  };
  const notify = (method, params) => send({ method, params });

  function publish(config, findings) {
    const byUri = new Map(published.get(config).map((uri) => [uri, []]));
    for (const finding of findings) {
      const document = documents.get(finding.file);
      const uri = document?.uri ?? pathToFileURL(finding.file).href;
      const source = document?.text ?? readFileSync(finding.file, 'utf8');
      byUri.set(uri, [...(byUri.get(uri) ?? []), diagnosticOf(finding, source)]);
    }
    for (const [uri, diagnostics] of byUri) {
      notify('textDocument/publishDiagnostics', { uri, diagnostics });
    }
    published.set(
      config,
      [...byUri].filter(([, diagnostics]) => diagnostics.length > 0).map(([uri]) => uri)
    );
  }

  function finish({ failure, findings, isPassing }) {
    const config = running;
    running = undefined;
    if (findings !== undefined) {
      shownFailure = undefined;
      // After another change the places are those of an older text, and the next check is on its way.
      if (!waiting.has(config)) publish(config, findings);
    } else if (isPassing) {
      // A syntax error, as in half a line. What was found before stays until the project is whole again.
      notify('window/logMessage', { type: INFO, message: failure });
    } else if (failure !== shownFailure) {
      shownFailure = failure;
      notify('window/showMessage', { type: ERROR, message: `${NAME}: ${failure}` });
    }
    if (timer === undefined) next();
  }

  function next() {
    timer = undefined;
    const [config] = waiting;
    if (running !== undefined || config === undefined) return;
    waiting.delete(config);
    running = config;
    if (worker === undefined) {
      worker = new Worker(new URL('./check-worker.mjs', import.meta.url));
      worker.on('message', finish);
    }
    const unsaved = new Map([...documents].map(([path, { text }]) => [path, text]));
    worker.postMessage({ config, unsaved });
  }

  function schedule(configs) {
    for (const config of configs) {
      if (config === undefined) continue;
      waiting.add(config);
      if (!published.has(config)) published.set(config, []);
    }
    clearTimeout(timer);
    timer = setTimeout(next, PAUSE_MS);
  }

  /** What each message of the editor does. A result is the answer to a request. */
  const handlers = {
    initialize: () => ({
      capabilities: { textDocumentSync: { openClose: true, change: FULL_TEXT, save: true } },
      serverInfo: { name: NAME },
    }),
    shutdown: () => null,
    exit,
    'textDocument/didOpen': ({ textDocument: { text, uri } }) => {
      const path = pathOf(uri);
      if (path === undefined) return;
      documents.set(path, { text, uri });
      schedule([configOf(path)]);
    },
    'textDocument/didChange': ({ contentChanges, textDocument: { uri } }) => {
      const path = pathOf(uri);
      if (!documents.has(path)) return;
      documents.set(path, { text: contentChanges.at(-1).text, uri });
      schedule([configOf(path)]);
    },
    'textDocument/didSave': ({ textDocument: { uri } }) => {
      const path = pathOf(uri);
      if (path !== undefined) schedule([configOf(path)]);
    },
    'textDocument/didClose': ({ textDocument: { uri } }) => {
      const path = pathOf(uri);
      if (documents.delete(path)) schedule([configOf(path)]);
    },
    'workspace/didChangeWatchedFiles': () => schedule(published.keys()),
  };

  readMessages(input, ({ id, method, params }) => {
    // Without a method it is the answer to a request, and this server makes none.
    if (method === undefined) return;
    const handler = handlers[method];
    const result = handler?.(params);
    if (id === undefined) return;
    if (handler === undefined) {
      send({ id, error: { code: METHOD_NOT_FOUND, message: `${method} is not supported.` } });
    } else send({ id, result });
  });
  input.on('end', exit);
}
