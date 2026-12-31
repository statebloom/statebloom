// The server over real HTTP: the rules of `expectSyncServer`, through the adapters of the reference consumer
// and `createHttpIntentSubmitPort` as they are, and what it answers to a request that is wrong.
import type { Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { asWorkspaceId } from '@statebloom/core';
import type { MutationSender } from '@statebloom/store';
import { expectSyncServer } from '@statebloom/testing';
import { createBookmarkSubmitPort } from 'reference-consumer';
import { createBookmarkFeed } from 'reference-consumer/dist/feed.js';
import { afterAll, beforeAll, describe, expect, inject, it } from 'vitest';
import { createReferenceServer } from './server.ts';

declare module 'vitest' {
  // Set by the root `vitest.config.ts`.
  interface ProvidedContext {
    timeoutScale: number;
  }
}

const WORKSPACE = asWorkspaceId('11111111-1111-4111-8111-111111111111');
const OTHER = '99999999-9999-4999-8999-999999999999';
const FOLDER = '22222222-2222-4222-8222-222222222222';
const BOOKMARKS = `/api/v1/workspaces/${WORKSPACE}`;

let server: Server;
let origin = '';

beforeAll(async () => {
  server = createReferenceServer({
    file: ':memory:',
    workspacesOf: (token) =>
      new Map([
        ['mine', new Set([WORKSPACE])],
        ['theirs', new Set([OTHER])],
      ]).get(token),
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  origin = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});

afterAll(() => {
  server.closeAllConnections();
  server.close();
});

async function request(
  path: string,
  { body, method = 'POST', token = 'mine' }: { body?: unknown; method?: string; token?: string }
): Promise<{ body: unknown; status: number }> {
  const response = await fetch(`${origin}${path}`, {
    ...(body !== undefined && { body: typeof body === 'string' ? body : JSON.stringify(body) }),
    headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' },
    method,
  });
  const { status } = response;
  return { body: status === 204 ? undefined : await response.json(), status };
}

const send: MutationSender = ({ body, method, path }) => request(path, { body, method });

const create = (id: string) => ({
  id,
  intent_id: crypto.randomUUID(),
  title: 'Kernel docs',
  url: 'https://example.test/',
});

describe('the reference server', () => {
  it('keeps the rules of a sync server', () =>
    expectSyncServer({
      create: (n) => ({
        folder_id: FOLDER,
        sort_order: n,
        title: `Bookmark ${n}`,
        url: 'https://example.test/',
        workspace_id: WORKSPACE,
      }),
      source: createBookmarkFeed({ apiBaseUrl: origin, token: 'mine', workspaceId: WORKSPACE }),
      submit: createBookmarkSubmitPort(send, WORKSPACE),
      table: 'bookmarks',
      timeoutMs: 5000 * inject('timeoutScale'),
      update: (n) => ({ title: `Title ${n}` }),
    }));

  it('answers nobody without access, and shows no row of another workspace', async () => {
    const id = crypto.randomUUID();
    const path = `${BOOKMARKS}/folders/${FOLDER}/bookmarks`;
    expect((await request(path, { body: create(id), token: 'nobody' })).status).toBe(401);
    expect((await request(path, { body: create(id), token: 'theirs' })).status).toBe(403);
    expect((await request(`${BOOKMARKS}/feed`, { method: 'GET', token: 'theirs' })).status).toBe(
      403
    );
    expect((await request(path, { body: create(id) })).status).toBe(201);

    // By its id from a workspace of one's own: no conflict, which would hold the row.
    const theirs = `/api/v1/workspaces/${OTHER}/bookmarks/${id}`;
    const stale = { expected_revision: 7, intent_id: crypto.randomUUID() };
    const patched = await request(theirs, {
      body: { ...stale, title: 'Mine now' },
      method: 'PATCH',
      token: 'theirs',
    });
    expect(patched).toEqual({ body: { ok: false, reason: 'not_found' }, status: 404 });
    expect((await request(theirs, { body: stale, method: 'DELETE', token: 'theirs' })).status).toBe(
      204
    );
    const mine = await request(`${BOOKMARKS}/bookmarks/${id}`, { body: stale, method: 'DELETE' });
    expect(mine.status).toBe(409); // it is still there
  });

  it('goes on with the revisions of a bookmark that is deleted and created again', async () => {
    const path = `${BOOKMARKS}/folders/${FOLDER}/bookmarks`;
    const id = crypto.randomUUID();
    const change = (expected_revision: number) => ({
      expected_revision,
      intent_id: crypto.randomUUID(),
    });
    const at = (rev: number) => ({ body: { bookmark: { rev } } });
    const item = `${BOOKMARKS}/bookmarks/${id}`;

    expect(await request(path, { body: create(id) })).toMatchObject(at(1));
    const edited = await request(item, { body: { ...change(1), title: 'New' }, method: 'PATCH' });
    expect(edited).toMatchObject(at(2));
    for (const revision of [3, 4]) {
      const removed = await request(item, { body: change(revision - 1), method: 'DELETE' });
      expect(removed.status).toBe(204);
      expect(await request(path, { body: create(id) })).toMatchObject(at(revision));
    }
    // An edit made on the first bookmark does not land on the last.
    const stale = await request(item, { body: { ...change(1), title: 'Old' }, method: 'PATCH' });
    expect(stale.status).toBe(409);
  });

  it('refuses a request it cannot read, and one with a field it would drop', async () => {
    const path = `${BOOKMARKS}/folders/${FOLDER}/bookmarks`;
    const id = crypto.randomUUID();
    const status = async (body: unknown, method = 'POST', at = path) =>
      (await request(at, { body, method })).status;
    expect(await status('{')).toBe(400);
    expect(await status({ ...create(id), title: 7 })).toBe(400);
    expect(await status({ ...create(id), intent_id: undefined })).toBe(400);
    expect(await status({ ...create(id), title: 'x'.repeat(70_000) })).toBe(413);
    expect(await status(create(id))).toBe(201);
    const change = { expected_revision: 1, intent_id: crypto.randomUUID(), sort_order: 2 };
    expect(await status(change, 'PATCH', `${BOOKMARKS}/bookmarks/${id}`)).toBe(400);
    expect(await status(change, 'PUT', `${BOOKMARKS}/bookmarks/${id}`)).toBe(405);
  });
});
