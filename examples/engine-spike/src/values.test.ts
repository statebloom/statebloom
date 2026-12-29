// What each engine makes of a value the feed or a write gives a column, against what Postgres makes of it.
import { afterAll, beforeAll, expect, it, vi } from 'vitest';
import { PGLITE, SQLITE, TANSTACK } from './engines';
import { report } from './harness/report';
import { FOLDERS, WORKSPACE } from './harness/server';
import { DrivenStore } from './harness/store';

const stores = [PGLITE, SQLITE, TANSTACK].map((it) => new DrivenStore(it));
const folderId = FOLDERS[0] ?? '';
const PARAMS = { folderId, priority: 9, search: '', until: '2100-01-01', workspaceId: WORKSPACE };
const ROW = {
  due_on: null,
  folder_id: folderId,
  id: 'bb000001-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
  pinned: false,
  priority: null,
  read_at: null,
  revision: 1,
  sort_order: 0,
  title: 'a',
  url: '',
  workspace_id: WORKSPACE,
};

beforeAll(async () => {
  vi.spyOn(console, 'error').mockImplementation(() => {});
  for (const store of stores) await store.open(PARAMS);
});
it('refuses the words Postgres reads as a date, on SQLite and TanStack DB', async () => {
  const row = { ...ROW, due_on: 'tomorrow' };
  const answers = [];
  for (const store of stores) {
    const changes = [{ op: 'upsert' as const, row }];
    answers.push((await store.ask({ changes, kind: 'sync', table: 'bookmarks' })).kind);
  }
  expect(answers).toEqual(['synced', 'error', 'error']);
});
afterAll(() => Promise.all(stores.map((it) => it.close())));

it.each<[column: string, value: unknown]>([
  ['priority', 'abc'],
  ['priority', '2'],
  ['priority', 1.5],
  ['priority', 2 ** 31],
  ['priority', true],
  ['pinned', 'yes'],
  ['pinned', 'true'],
  ['pinned', 1],
  ['pinned', 'maybe'],
  ['pinned', null],
  ['folder_id', 'x'],
  ['folder_id', folderId.toUpperCase()],
  ['folder_id', `{${folderId}}`],
  ['folder_id', folderId.replaceAll('-', '')],
  ['due_on', '2026-02-30'],
  ['due_on', '2026-01-02T23:30:00Z'],
  ['due_on', ''],
  ['read_at', '2026-01-01T08:00:00'],
  ['read_at', '2026-01-01'],
  ['read_at', '2026-01-01 08:00:00+00'],
  ['read_at', '2026-01-01T08:00:00.123999Z'],
  ['read_at', 'soon'],
  ['title', null],
  ['title', 5],
  ['title', 'a\u0000b'],
  ['title', 'e\u0301'],
])('%s = %j', async (column, value) => {
  const found = [];
  for (const store of stores) {
    await store.ask({ changes: [{ op: 'reset' }], kind: 'sync', table: 'bookmarks' });
    const row = { ...ROW, [column]: value };
    const answer = await store.ask({ changes: [{ op: 'upsert', row }], kind: 'sync', table: 'bookmarks' });
    const [shown] = await store.read('agenda', PARAMS).then(() => store.read('window', PARAMS));
    const more = await store.read('ruled', PARAMS);
    const folders = await store.read('folders', PARAMS);
    found.push(answer.kind === 'error' ? 'refused' : { folders, more, shown });
  }
  const show = (it: unknown) => (it === 'refused' ? it : JSON.stringify(it).slice(0, 400));
  report(`value | ${column} = ${JSON.stringify(value)} | ${found.map(show).join(' | ')}`);
  expect(found[1], 'SQLite').toEqual(found[0]);
  expect(found[2], 'TanStack DB').toEqual(found[0]);
});
