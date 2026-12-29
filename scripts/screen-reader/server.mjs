// The static server the screen reader runs load the built gallery from. It adds page-agent.js to the
// page and passes commands to it, so the harness can read the page's state in any browser without a
// browser automation protocol. Loopback only.
import { readFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import { dirname, extname, join, normalize, sep } from 'node:path';
import { fileURLToPath } from 'node:url';

const AGENT = join(dirname(fileURLToPath(import.meta.url)), 'page-agent.js');
const TYPES = {
  '.css': 'text/css; charset=utf-8',
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.svg': 'image/svg+xml',
};
const POLL_MS = 15_000;

/** An error that says the page stopped answering, so the browser cannot be relied on any more. */
const hung = (message) => Object.assign(new Error(message), { hung: true });

async function readJson(request) {
  const chunks = [];
  for await (const chunk of request) chunks.push(chunk);
  return JSON.parse(Buffer.concat(chunks).toString('utf8'));
}

/** Serves `root` and returns `{ url, open, evaluate, close }` for the page that is loaded. */
export async function startPageServer(
  root,
  { evaluateTimeout = 15_000, loadTimeout = 60_000 } = {}
) {
  /** @type {{ page: string } | null} */
  let page = null;
  let nextId = 0;
  const queue = [];
  const pending = new Map();
  let wake = () => {};
  /** @type {(page: any) => void} */
  let onHello = () => {};

  const handlers = {
    '/__sr/agent.js': async (_request, response) => {
      response.writeHead(200, { 'content-type': TYPES['.js'] }).end(await readFile(AGENT));
    },
    '/__sr/hello': async (request, response) => {
      page = await readJson(request);
      response.writeHead(204).end();
      onHello(page);
    },
    '/__sr/next': async (_request, response, url) => {
      if (url.searchParams.get('page') !== page?.page) {
        response.writeHead(410).end();
        return;
      }
      if (queue.length === 0) {
        await /** @type {Promise<void>} */ (
          new Promise((resolve) => {
            const timer = setTimeout(resolve, POLL_MS);
            wake = () => {
              clearTimeout(timer);
              resolve();
            };
          })
        );
      }
      if (url.searchParams.get('page') !== page?.page || queue.length === 0) {
        response.writeHead(204).end();
        return;
      }
      response.writeHead(200, { 'content-type': 'application/json' });
      response.end(JSON.stringify(queue.shift()));
    },
    '/__sr/result': async (request, response) => {
      const { error, id, value } = await readJson(request);
      response.writeHead(204).end();
      const waiting = pending.get(id);
      pending.delete(id);
      if (error === undefined) waiting?.resolve(value);
      else waiting?.reject(new Error(error));
    },
  };

  const server = createServer(async (request, response) => {
    const url = new URL(request.url ?? '/', 'http://localhost');
    try {
      const handler = handlers[url.pathname];
      if (handler) {
        await handler(request, response, url);
        return;
      }
      const file = normalize(join(root, decodeURIComponent(url.pathname)));
      if (!file.startsWith(normalize(root) + sep)) {
        response.writeHead(403).end();
        return;
      }
      /** @type {Buffer | string} */
      let body = await readFile(file);
      if (extname(file) === '.html') {
        body = body
          .toString('utf8')
          .replace('<head>', '<head><script src="/__sr/agent.js"></script>');
      }
      response.writeHead(200, {
        'cache-control': 'no-store',
        'content-type': TYPES[extname(file)] ?? 'application/octet-stream',
      });
      response.end(body);
    } catch {
      response.writeHead(404).end('not found');
    }
  });
  await new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', () => resolve(undefined));
  });

  const evaluate = (code, timeout = evaluateTimeout) =>
    new Promise((resolve, reject) => {
      const id = (nextId += 1);
      const timer = setTimeout(() => {
        pending.delete(id);
        reject(hung(`the page did not answer within ${timeout} ms`));
      }, timeout);
      const settle = (done) => (result) => {
        clearTimeout(timer);
        done(result);
      };
      pending.set(id, { reject: settle(reject), resolve: settle(resolve) });
      queue.push({ code, id });
      wake();
    });

  return {
    close: () => {
      server.closeAllConnections();
      return new Promise((resolve) => {
        server.close(resolve);
      });
    },
    evaluate,
    /** Waits for the page `load` leads to: the first page, or the one a navigation opens. */
    async open(load, timeout = loadTimeout) {
      let timer;
      const loaded = new Promise((resolve, reject) => {
        onHello = resolve;
        timer = setTimeout(() => reject(hung('the browser did not load the page')), timeout);
      });
      queue.length = 0;
      try {
        // Both are awaited at once: when `load` fails, `loaded` still rejects later, and a rejection
        // nobody handles ends the process.
        const [hello] = await Promise.all([loaded, load()]);
        return hello;
      } finally {
        clearTimeout(timer);
      }
    },
    url: `http://127.0.0.1:${/** @type {import('node:net').AddressInfo} */ (server.address()).port}`,
  };
}
