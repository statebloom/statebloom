// `expectSyncServer` of `@statebloom/testing` against the bookmark server, through the app's own submit
// port, and against the same server with one fault at a time.
import { asWorkspaceId } from '@statebloom/core';
import type { MutationSender, RowChange, SyncSource } from '@statebloom/store';
import { expectSyncServer } from '@statebloom/testing';
import { describe, expect, it } from 'vitest';
import readme from '../../../packages/store/README.md?raw';
import policyPage from '../../../site/src/pages/sync-policy.astro?raw';
import { createBookmarkSubmitPort } from './bookmark-app';
import { createFakeBookmarkServer, type FakeBookmarkServer } from './fake-server';

const WORKSPACE = asWorkspaceId('11111111-1111-4111-8111-111111111111');
const FOLDER = '22222222-2222-4222-8222-222222222222';

type Served = Pick<FakeBookmarkServer, 'feed' | 'send'>;

/** The report of the check, whether it passed or not, on the server or on what `fault` makes of it. */
async function reportOn(
  fault: (server: FakeBookmarkServer) => Partial<Served> = () => ({}),
  options: { deletes?: boolean } = {}
): Promise<string> {
  const server = createFakeBookmarkServer();
  const { feed, send } = { ...server, ...fault(server) };
  let printed = '';
  try {
    await expectSyncServer({
      ...options,
      create: (n) => ({
        folder_id: FOLDER,
        sort_order: n,
        title: `Bookmark ${n}`,
        url: 'https://example.test/',
        workspace_id: WORKSPACE,
      }),
      print: (report) => {
        printed = report;
      },
      source: feed,
      submit: createBookmarkSubmitPort(send, WORKSPACE),
      table: 'bookmarks',
      timeoutMs: 300,
      update: (n) => ({ title: `Title ${n}` }),
    });
  } catch (error) {
    return (error as Error).message;
  }
  return printed;
}

const named = (report: string, verdict: 'BROKEN' | 'kept'): string[] =>
  [...report.matchAll(new RegExp(`^${verdict} +([a-z0-9-]+):`, 'gm'))].map((it) => it[1] ?? '');

type Request = Parameters<MutationSender>[0];
const idIn = ({ path }: Request): string => path.split('/').at(-1) ?? '';
const withBody = (request: Request, body: Record<string, unknown>): Request => ({
  ...request,
  body: { ...request.body, ...body },
});

const feedWith = (
  { feed }: FakeBookmarkServer,
  change: (changes: ReadonlyArray<RowChange>) => ReadonlyArray<RowChange>
): SyncSource => ({
  start: (sink) =>
    feed.start({ applyChanges: (table, changes) => sink.applyChanges(table, change(changes)) }),
});

/** Ignores the expected revision of the requests of `method`. */
const unchecked =
  (method: Request['method']) =>
  ({ head, send }: FakeBookmarkServer): Partial<Served> => ({
    send: (request) => {
      const current = head(idIn(request));
      return request.method === method && current !== undefined
        ? send(withBody(request, { expected_revision: current.rev }))
        : send(request);
    },
  });

const snapshot = (rows: ReadonlyArray<Record<string, unknown>>): RowChange[] => [
  ...rows.map((row): RowChange => ({ op: 'upsert', row })),
  { op: 'snapshot-end' },
];

/** Each fault, with the cases that have to find it. */
const FAULTS: Record<
  string,
  { breaks: string[]; fault: (server: FakeBookmarkServer) => Partial<Served> }
> = {
  'a stale write accepted': { breaks: ['stale-write'], fault: unchecked('PATCH') },
  'a repeated intent_id applied twice': {
    breaks: ['repeat-accepted'],
    fault({ head, send }) {
      const seen = new Set<unknown>();
      return {
        async send(request) {
          const id = request.body['intent_id'];
          const current = head(idIn(request));
          if (request.method === 'PATCH' && current !== undefined && seen.has(id)) {
            const intent_id = crypto.randomUUID();
            return send(withBody(request, { expected_revision: current.rev, intent_id }));
          }
          const response = await send(request);
          if (response.status < 300) seen.add(id);
          return response;
        },
      };
    },
  },
  'a repeat answered as a conflict with itself': {
    breaks: ['repeat-accepted'],
    fault: ({ send }) => ({ send: (request) => send(withBody(request, { intent_id: undefined })) }),
  },
  'a revision numbered from 0': {
    breaks: ['revision-from-1', 'feed-changes'],
    fault: (server) => ({
      feed: feedWith(server, (changes) =>
        changes.map((it) =>
          it.op === 'upsert'
            ? { op: 'upsert', row: { ...it.row, revision: Number(it.row['revision']) - 1 } }
            : it
        )
      ),
      async send(request) {
        const expected = Number(request.body['expected_revision']);
        const response = await server.send(withBody(request, { expected_revision: expected + 1 }));
        const { bookmark } = (response.body ?? {}) as { bookmark?: { rev: number } };
        if (bookmark === undefined) return response;
        return { ...response, body: { ok: true, bookmark: { rev: bookmark.rev - 1 } } };
      },
    }),
  },
  'a reset with no snapshot-end': {
    breaks: ['snapshot-complete'],
    fault: (server) => ({
      feed: feedWith(server, (changes) => changes.filter((it) => it.op !== 'snapshot-end')),
    }),
  },
  'a change sent ahead of the snapshot that holds it': {
    breaks: ['snapshot-first'],
    fault: ({ feed, rows }) => ({
      feed: {
        async start(sink) {
          let isFollowing = false;
          const stop = await feed.start({
            async applyChanges(table, changes) {
              if (isFollowing) await sink.applyChanges(table, changes);
            },
          });
          isFollowing = true;
          await sink.applyChanges('bookmarks', [{ op: 'reset' }]);
          await sink.applyChanges('bookmarks', snapshot(rows()));
          return stop;
        },
      },
    }),
  },
  'a change between the snapshot and the feed lost': {
    breaks: ['snapshot-first'],
    fault: ({ feed, rows }) => ({
      feed: {
        async start(sink) {
          const held = rows();
          await sink.applyChanges('bookmarks', [{ op: 'reset' }]);
          await sink.applyChanges('bookmarks', snapshot(held));
          return feed.start({
            async applyChanges(table, changes) {
              if (changes[0]?.op !== 'reset') await sink.applyChanges(table, changes);
            },
          });
        },
      },
    }),
  },
  'a refused create that wrote its row': {
    breaks: ['refusal-commits-nothing'],
    fault: ({ rename, send }) => ({
      async send(request) {
        const response = await send(request);
        if (request.method === 'POST' && response.status === 409) {
          rename(String(request.body['id']), 'overwritten');
        }
        return response;
      },
    }),
  },
  'a 404 for the delete of a row that is gone': {
    breaks: ['delete-of-a-gone-row'],
    fault({ head, send }) {
      const applied = new Set<unknown>();
      return {
        async send(request) {
          const id = request.body['intent_id'];
          const isGone = head(idIn(request)) === undefined;
          if (request.method === 'DELETE' && isGone && !applied.has(id)) {
            return { body: { ok: false }, status: 404 };
          }
          applied.add(id);
          return send(request);
        },
      };
    },
  },
  'a delete that ignores the expected revision': {
    breaks: ['delete-stale'],
    fault: unchecked('DELETE'),
  },
  'a feed without deletes': {
    breaks: ['feed-deletes'],
    fault: (server) => ({
      feed: feedWith(server, (changes) => changes.filter((it) => it.op !== 'delete')),
    }),
  },
};

describe('expectSyncServer', () => {
  it('passes on the bookmark server, says what it did and what no answer shows', async () => {
    const report = await reportOn();
    expect(named(report, 'BROKEN')).toEqual([]);
    expect(report).toMatch(/^the sync server keeps 13 of 13 rules:/);
    expect(report).toContain('- an update made on revision 1: a conflict at revision 2');
    expect(report).toMatch(/Left to you.*\n +- How long an applied `intent_id` is remembered/);
  });

  it('has its cases named beside the rules of the README and of the policy page', async () => {
    for (const name of named(await reportOn(), 'kept')) {
      expect(readme).toContain(`\`${name}\``);
      expect(policyPage).toContain(`<code>${name}</code>`);
    }
  });

  it('lists the rules on deletes as not checked for an application that has none', async () => {
    const report = await reportOn(undefined, { deletes: false });
    expect(report).toMatch(/^the sync server keeps 9 of 9 rules:/);
    expect(report).toMatch(/- The server accepts the delete of a row .*`deletes` is false/);
  });

  it.each(Object.entries(FAULTS))('fails on %s', async (_name, { breaks, fault }) => {
    expect(named(await reportOn(fault), 'BROKEN')).toEqual(expect.arrayContaining(breaks));
  });
});
