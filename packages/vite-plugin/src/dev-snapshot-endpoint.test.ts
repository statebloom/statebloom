// @vitest-environment node
// Who the snapshot endpoint answers. A fake server, since a test cannot count on a second address of
// this computer; dev-snapshot.browser.test.ts asks a real one.
import type { IncomingMessage, ServerResponse } from 'node:http';
import type { ViteDevServer } from 'vite';
import { describe, expect, it, vi } from 'vitest';
import { serveDevSnapshot } from './dev-snapshot-endpoint.js';

async function ask(remoteAddress: string | undefined): Promise<{ asked: number; status: number }> {
  let answer: (value: { id: number; page: string; snapshot: object }) => void = () => {};
  const send = vi.fn((_event: string, { id }: { id: number }) =>
    answer({ id, page: '/', snapshot: {} })
  );
  let handle: (request: IncomingMessage, response: ServerResponse, next: () => void) => void;
  serveDevSnapshot({
    config: { base: '/' },
    environments: {
      client: {
        hot: { on: (_event: string, listener: typeof answer) => (answer = listener), send },
      },
    },
    middlewares: { use: (middleware: typeof handle) => (handle = middleware) },
  } as unknown as ViteDevServer);

  const { promise, resolve } = Promise.withResolvers<number>();
  let status = 0;
  handle!(
    {
      method: 'GET',
      originalUrl: '/__statebloom/snapshot',
      socket: { remoteAddress },
    } as unknown as IncomingMessage,
    {
      end: () => resolve(status),
      writeHead: (code: number) => (status = code),
    } as unknown as ServerResponse,
    () => resolve(0)
  );
  return { status: await promise, asked: send.mock.calls.length };
}

describe('the peers of the snapshot endpoint', () => {
  it.each(['127.0.0.1', '127.1.2.3', '::1', '::ffff:127.0.0.1'])('answers %s', async (peer) => {
    expect(await ask(peer)).toEqual({ status: 200, asked: 1 });
  });

  it.each(['192.168.1.20', '10.127.0.1', '::ffff:192.168.1.20', 'fe80::1', undefined])(
    'refuses %s without asking the page',
    async (peer) => {
      expect(await ask(peer)).toEqual({ status: 403, asked: 0 });
    }
  );
});
