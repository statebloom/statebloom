// `GET /__statebloom/snapshot` of the dev server: the `devSnapshot()` of a page that is open in a browser. The `dev_snapshot`
// tool of `@statebloom/mcp` reads it, for an agent that cannot evaluate code in the page.
//
// The page has the facts and the server has the address, so the server asks over Vite's own websocket and the first
// page that answers counts. The page answers from a module that the plugin imports into each component module of
// the client. `devSnapshot()` has no value of a signal and redacts the intent log, so nothing here has to.
import type { ViteDevServer } from 'vite';

/** Below the base path of the server. */
export const SNAPSHOT_PATH = '__statebloom/snapshot';
export const SNAPSHOT_MODULE = 'virtual:statebloom-dev-snapshot';
export const RESOLVED_SNAPSHOT_MODULE = `\0${SNAPSHOT_MODULE}`;

const EVENT = 'statebloom:dev-snapshot';
const ANSWER_MS = 3000;
// `127.0.0.0/8` and `::1`, the first also as an IPv6 socket writes it.
const LOOPBACK = /^(?:::1|(?:::ffff:)?127\.\d+\.\d+\.\d+)$/;

/**
 * The module in the page. It loads the snapshot code when it is first asked for. A tool that evaluates code in the page
 * calls its export: `/@id/@statebloom/view/dev` would be a second copy beside the one Vite bundled for the application,
 * with nothing in it.
 */
export const SNAPSHOT_MODULE_SOURCE = `export const devSnapshot = async (options) =>
  (await import('@statebloom/view/dev')).devSnapshot(options);
if (import.meta.hot) {
  import.meta.hot.on('${EVENT}', async ({ id, signal }) => {
    const answer = { id, page: location.pathname };
    try {
      answer.snapshot = await devSnapshot(signal === undefined ? {} : { signal });
    } catch (error) {
      answer.error = String(error);
    }
    import.meta.hot.send('${EVENT}', answer);
  });
}
`;

interface Answer {
  readonly error?: string;
  readonly id: number;
  /** The path of the page that answered. */
  readonly page: string;
  readonly snapshot?: unknown;
}

/** Adds the endpoint to `server`, for loopback peers. Call it after Vite's own middlewares, which refuse a foreign host. */
export function serveDevSnapshot(server: ViteDevServer): void {
  const { hot } = server.environments.client;
  const waiting = new Map<number, (answer: Answer) => void>();
  let lastId = 0;
  hot.on(EVENT, (answer: Answer) => waiting.get(answer.id)?.(answer));

  const ask = async (signal: string | null): Promise<Answer | undefined> => {
    const { promise, resolve } = Promise.withResolvers<Answer | undefined>();
    const id = (lastId += 1);
    const timer = setTimeout(resolve, ANSWER_MS, undefined);
    waiting.set(id, resolve);
    hot.send(EVENT, { id, ...(signal === null ? {} : { signal }) });
    try {
      return await promise;
    } finally {
      clearTimeout(timer);
      waiting.delete(id);
    }
  };

  server.middlewares.use((request, response, next) => {
    // Vite has taken the base path off `url`, and may have replaced the rest with `/index.html`.
    const url = new URL(request.originalUrl ?? '/', 'http://localhost');
    if (request.method !== 'GET' || url.pathname !== `${server.config.base}${SNAPSHOT_PATH}`) {
      next();
      return;
    }
    const reply = (status: number, body: object): void => {
      response.writeHead(status, {
        'cache-control': 'no-store',
        'content-type': 'application/json',
      });
      response.end(JSON.stringify(body));
    };
    // `vite --host` serves the network, and the snapshot is for tools on this computer.
    if (!LOOPBACK.test(request.socket.remoteAddress ?? '')) {
      reply(403, {
        error: 'The snapshot answers this computer only. Ask the dev server at localhost.',
      });
      return;
    }
    void ask(url.searchParams.get('signal')).then((answer) => {
      if (answer === undefined) {
        reply(504, {
          error:
            'No page with a StateBloom component answered. Open the app from this dev server in a browser.',
        });
      } else if (answer.error === undefined) {
        reply(200, { page: answer.page, snapshot: answer.snapshot });
      } else {
        reply(500, { error: `The page ${answer.page} has no snapshot: ${answer.error}` });
      }
    });
  });
}
