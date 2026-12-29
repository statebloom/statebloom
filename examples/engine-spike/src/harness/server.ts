// The server of a sequence: the rules of reference-consumer's fake server, for the tables of the spike and
// with the faults a network has. It is deterministic, so each engine has one of its own that behaves the same.
import type { MutationResponse, MutationSender, RowChange } from '@statebloom/store';
import type { Random } from './random';

export type ServerRow = Record<string, unknown> & { id: string; revision: number };
export const TABLE_NAMES = ['bookmarks', 'notes', 'links', 'rules'] as const;
export type TableName = (typeof TABLE_NAMES)[number];

const PATHS = /\/(?:folders\/[^/]+\/)?(bookmarks|notes)(?:\/([^/]+))?$/;

export class Server {
  /** The changes the feed has not delivered yet, in order. */
  pending: Array<{ change: RowChange; table: TableName }> = [];
  readonly tables: Readonly<Record<TableName, Map<string, ServerRow>>> = {
    bookmarks: new Map(),
    links: new Map(),
    notes: new Map(),
    rules: new Map(),
  };
  /** Rows a newer revision replaced: a feed that starts again from an older place delivers them late. */
  replaced: Array<{ row: ServerRow; table: TableName }> = [];
  readonly #answers = new Map<string, MutationResponse>();
  readonly #revoked = new Set<string>();
  readonly #seen = new Set<string>();

  save(table: TableName, row: ServerRow): void {
    const before = this.tables[table].get(row.id);
    if (before !== undefined && this.#isVisible(table, before)) {
      this.replaced.push({ row: before, table });
    }
    this.tables[table].set(row.id, row);
    if (this.#isVisible(table, row)) this.pending.push({ change: { op: 'upsert', row }, table });
  }

  remove(table: TableName, id: string): void {
    if (this.tables[table].delete(id)) {
      this.pending.push({ change: { key: { id }, op: 'delete' }, table });
    }
  }

  revoke(folder: string): void {
    this.#revoked.add(folder);
    this.pending = [];
    this.replaced = [];
  }

  grant(folder: string): void {
    this.#revoked.delete(folder);
  }

  isRevoked(folder: string): boolean {
    return this.#revoked.has(folder);
  }

  /** The rows of `table` this user may read; the changes before it are in it. */
  snapshot(table: TableName): ReadonlyArray<ServerRow> {
    this.pending = this.pending.filter((it) => it.table !== table);
    return [...this.tables[table].values()].filter((row) => this.#isVisible(table, row));
  }

  #isVisible(table: TableName, row: ServerRow): boolean {
    const isOpen = (id: unknown): boolean => {
      const bookmark = this.tables.bookmarks.get(String(id).toLowerCase());
      return bookmark === undefined || !this.#revoked.has(String(bookmark['folder_id']).toLowerCase());
    };
    if (table === 'notes') return isOpen(row['bookmark_id']);
    if (table === 'links') return isOpen(row['from_id']) && isOpen(row['to_id']);
    return !this.#revoked.has(String(row['folder_id']).toLowerCase());
  }

  /** The last digit of the write's id picks its fault: a refusal, a 503 first, or an answer that is lost. */
  readonly send: MutationSender = async ({ body, method, path }) => {
    const intent = String(body['intent_id']);
    const fault = intent.at(-1);
    const isFirst = !this.#seen.has(intent);
    this.#seen.add(intent);
    if (fault === 'c') return { body: { ok: false, reason: 'refused' }, status: 422 };
    if (fault === 'b' && isFirst) return { body: null, retryAfterMs: 1, status: 503 };
    const answer = this.#answers.get(intent) ?? this.#apply(method, path, body);
    if (answer.status < 300) this.#answers.set(intent, answer);
    if (fault === 'a' && isFirst) throw new TypeError('the answer was lost');
    return answer;
  };

  #apply(method: string, path: string, body: Record<string, unknown>): MutationResponse {
    const [, table, found] = PATHS.exec(path) ?? [];
    const { expected_revision: expected, intent_id: _, ...change } = body;
    const id = found ?? String(change['id']);
    const rows = this.tables[table as TableName];
    const current = rows.get(id);
    const refused = (status: number, reason: string): MutationResponse => ({
      body: { ok: false, reason },
      status,
    });
    const saved = (status: number, row: ServerRow): MutationResponse => {
      this.save(table as TableName, row);
      return { body: { bookmark: { rev: row.revision }, ok: true }, status };
    };
    if (method === 'POST') {
      if (current !== undefined) return refused(409, 'exists');
      if (table === 'bookmarks') {
        if (typeof change['title'] !== 'string' || typeof change['folder_id'] !== 'string') {
          return refused(422, 'incomplete');
        }
        if (this.#revoked.has(change['folder_id'].toLowerCase())) return refused(403, 'no access');
        return saved(201, { ...EMPTY_BOOKMARK, ...change, id, revision: 1 });
      }
      if (typeof change['bookmark_id'] !== 'string' || !this.tables.bookmarks.has(change['bookmark_id'])) {
        return refused(422, 'no bookmark');
      }
      return saved(201, { deleted_at: null, ...change, id, revision: 1 });
    }
    if (current === undefined) {
      return method === 'DELETE' ? { body: undefined, status: 204 } : refused(404, 'not_found');
    }
    if (!this.#isVisible(table as TableName, current)) return refused(403, 'no access');
    if (expected !== current.revision) {
      const { revision: rev, ...record } = current;
      return { body: { head: { record, rev }, ok: false, reason: 'stale_revision' }, status: 409 };
    }
    if (method === 'DELETE') {
      this.remove(table as TableName, id);
      return { body: undefined, status: 204 };
    }
    return saved(200, { ...current, ...change, id, revision: current.revision + 1 });
  }
}

export const EMPTY_BOOKMARK = {
  deleted_at: null,
  due_on: null,
  pinned: false,
  priority: null,
  read_at: null,
  sort_order: 0,
  url: 'https://example.test/',
};

// ── Generated values ───────────────────────────────────────────────────────────────────────────────

export const WORKSPACE = 'abcdef11-1111-4111-8111-111111111111';
export const OTHER_WORKSPACE = 'abcdef99-1111-4111-8111-111111111111';
export const FOLDERS = ['1', '2', '3', '4'].map((it) => `f0ade${it}00-2222-4222-8222-222222222222`);
const uuid = (kind: string, at: number) =>
  `${kind}${String(at).padStart(6, '0')}-aaaa-4aaa-8aaa-aaaaaaaaaaaa`;
/** Pools small enough that a sequence meets the same row again. */
export const BOOKMARKS = Array.from({ length: 30 }, (_, at) => uuid('bb', at));
export const NOTES = Array.from({ length: 24 }, (_, at) => uuid('cc', at));
const LINKS = Array.from({ length: 40 }, (_, at) => uuid('dd', at));
const RULES = Array.from({ length: 14 }, (_, at) => uuid('ee', at));

const TITLES = [
  'alpha', 'Alpha', 'ALPHA', 'beta', 'Zebra', 'zebra', '_under', '100% done', 'a_b', 'aXb', 'éclair',
  'Éclair', 'eclair', '😀 smile', '～ wide', "it's", String.raw`back\slash`, '"quoted"', ' space', '',
  'null', 'true', '10', '9',
];
export const SEARCHES = ['al', 'A', 'é', '%', '_', '\\', "'", '😀', '"', '1', ''];
export const DAYS = ['2025-12-31', '2026-01-02', '2026-01-10', '2026-02-01'];
/** Two spellings of one instant, and instants whose text sorts in another order than their time. */
const INSTANTS = [
  '2026-01-01T08:00:00Z', '2026-01-01T10:00:00+02:00', '2026-01-01T09:30:00.123456+02:00',
  '2026-01-01T07:59:59.999Z', '2025-12-31T23:00:00-05:00', '2026-03-01 12:00:00+00',
];
const title = (random: Random) => random.pick(TITLES);
const spelled = (random: Random, id: string) => (random.chance(0.1) ? id.toUpperCase() : id);

/** A partial change of a bookmark, of columns the overlay shows. */
export function bookmarkEdit(random: Random): Record<string, unknown> {
  const change: Record<string, unknown> = {};
  if (random.chance(0.5)) change['title'] = title(random);
  if (random.chance(0.4)) change['pinned'] = random.chance(0.5);
  if (random.chance(0.4)) change['priority'] = random.pick([null, 1, 2, 3]);
  if (random.chance(0.4)) change['due_on'] = random.pick([null, ...DAYS]);
  return Object.keys(change).length === 0 ? { title: title(random) } : change;
}

export function newBookmark(random: Random): Record<string, unknown> {
  return {
    due_on: random.pick([null, ...DAYS]),
    folder_id: spelled(random, random.pick(FOLDERS)),
    pinned: random.chance(0.4),
    priority: random.pick([null, null, 1, 2, 3]),
    read_at: random.pick([null, null, ...INSTANTS]),
    sort_order: random.int(4),
    title: title(random),
    url: 'https://example.test/',
    workspace_id: WORKSPACE,
  };
}

export function newNote(random: Random): Record<string, unknown> {
  return {
    body: title(random),
    bookmark_id: random.pick(BOOKMARKS),
    created_at: random.pick(INSTANTS),
    workspace_id: WORKSPACE,
  };
}

/** Another client's change. It draws the same numbers whatever the server holds. */
export function changeByOthers(server: Server, random: Random): void {
  const table = random.pick(['bookmarks', 'bookmarks', 'bookmarks', 'notes', 'links', 'rules'] as const);
  const ids = { bookmarks: BOOKMARKS, links: LINKS, notes: NOTES, rules: RULES }[table];
  const id = random.pick(ids);
  const current = server.tables[table].get(id);
  const isDelete = random.chance(0.15);
  const row = {
    bookmarks: () => ({
      ...newBookmark(random),
      deleted_at: random.chance(0.1) ? '2026-01-05T00:00:00Z' : null,
      ...(random.chance(0.1) && { workspace_id: OTHER_WORKSPACE }),
    }),
    links: () => ({
      from_id: spelled(random, random.pick(BOOKMARKS)),
      to_id: random.pick(BOOKMARKS),
      workspace_id: WORKSPACE,
    }),
    notes: () => ({ ...newNote(random), deleted_at: random.chance(0.1) ? '2026-01-05T00:00:00Z' : null }),
    rules: () => ({
      folder_id: random.pick(FOLDERS),
      is_urgent: random.chance(0.5),
      label: title(random),
      priority: random.pick([null, 1, 2, 3]),
      sla_date: random.pick([null, ...DAYS]),
      workspace_id: WORKSPACE,
    }),
  }[table]();
  if (isDelete) server.remove(table, id);
  else server.save(table, { ...row, id, revision: (current?.revision ?? 0) + 1 });
}

/** Another client's edit of one row, so that a write made on the revision before it is stale. */
export function editByOthers(
  server: Server,
  table: 'bookmarks' | 'notes',
  id: string,
  random: Random
): void {
  const current = server.tables[table].get(id);
  if (current === undefined) return;
  const change = table === 'bookmarks' ? bookmarkEdit(random) : { body: title(random) };
  server.save(table, { ...current, ...change, revision: current.revision + 1 });
}
